//! Hears of changes in folders.

use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{Receiver, RecvTimeoutError, Sender, channel};
use std::time::{Duration, Instant};

use notify::event::ModifyKind;
use notify::{Event, EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use crate::LibraryError;
use crate::source::is_track;

/// How long it has to be quiet before a change is reported. Copying a file is one long change, and
/// one that is only half there is not worth reading.
const QUIET: Duration = Duration::from_secs(1);
/// Reported after this long even if it never gets quiet.
const LIMIT: Duration = Duration::from_secs(15);
/// How often to see whether a drive has come or gone. Nothing tells of that.
const LOOK: Duration = Duration::from_secs(5);

enum Word {
    Folders(Vec<PathBuf>),
    Changed,
    Stop,
}

/// Watches folders on a thread of its own, until it is dropped.
#[derive(Debug)]
pub struct FolderWatch {
    words: Sender<Word>,
}

impl FolderWatch {
    /// `changed` is called after something may have changed in a folder.
    pub fn start(changed: impl Fn() + Send + 'static) -> Result<Self, LibraryError> {
        let refused = |e: String| LibraryError::Watch(e);
        let (words, heard) = channel();
        let tell = words.clone();
        let watcher = notify::recommended_watcher(move |event: notify::Result<Event>| {
            // After an error something may have been missed.
            if event.as_ref().map_or(true, matters) {
                let _ = tell.send(Word::Changed);
            }
        })
        .map_err(|e| refused(e.to_string()))?;
        let folders = Folders {
            watcher,
            wanted: Vec::new(),
            watched: HashSet::new(),
        };
        std::thread::Builder::new()
            .name("lumindeck-folders".into())
            .spawn(move || listen(&heard, folders, changed))
            .map_err(|e| refused(e.to_string()))?;
        Ok(Self { words })
    }

    /// Watches these folders and no others.
    pub fn set_folders(&self, folders: Vec<PathBuf>) {
        let _ = self.words.send(Word::Folders(folders));
    }
}

impl Drop for FolderWatch {
    fn drop(&mut self) {
        let _ = self.words.send(Word::Stop);
    }
}

/// Whether an event can mean that the library is out of date.
fn matters(event: &Event) -> bool {
    match event.kind {
        EventKind::Access(_) => event.need_rescan(),
        // Of a folder that is new, gone or renamed only the name is known, so any name counts.
        EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_)) => {
            true
        }
        _ => event.need_rescan() || event.paths.iter().any(|path| is_track(path)),
    }
}

struct Folders {
    watcher: RecommendedWatcher,
    wanted: Vec<PathBuf>,
    watched: HashSet<PathBuf>,
}

impl Folders {
    /// Watches what is wanted and there. `true` if a folder has come or gone.
    fn tend(&mut self) -> bool {
        let there: HashSet<&Path> = self
            .wanted
            .iter()
            .map(PathBuf::as_path)
            .filter(|folder| folder.is_dir())
            .collect();
        let watcher = &mut self.watcher;
        let before = self.watched.len();
        self.watched.retain(|folder| {
            let stays = there.contains(folder.as_path());
            if !stays {
                // It may have ended by itself when the drive was pulled out.
                let _ = watcher.unwatch(folder);
            }
            stays
        });
        let mut moved = self.watched.len() != before;
        for folder in there {
            // One that cannot be watched is tried again next time.
            if !self.watched.contains(folder)
                && watcher.watch(folder, RecursiveMode::Recursive).is_ok()
            {
                self.watched.insert(folder.into());
                moved = true;
            }
        }
        moved
    }
}

fn listen(heard: &Receiver<Word>, mut folders: Folders, changed: impl Fn()) {
    // When the change that is going on began, and when it was last heard of.
    let mut going_on: Option<(Instant, Instant)> = None;
    loop {
        let due = going_on.map(|(first, last)| (first + LIMIT).min(last + QUIET));
        if due.is_some_and(|due| due <= Instant::now()) {
            going_on = None;
            changed();
            continue;
        }
        let wait = due.map_or(LOOK, |due| due.saturating_duration_since(Instant::now()));
        match heard.recv_timeout(wait) {
            Ok(Word::Changed) => {
                let now = Instant::now();
                going_on = Some((going_on.map_or(now, |(first, _)| first), now));
            }
            Ok(Word::Folders(wanted)) => {
                folders.wanted = wanted;
                folders.tend();
            }
            Err(RecvTimeoutError::Timeout) => {
                if due.is_none() && folders.tend() {
                    changed();
                }
            }
            Ok(Word::Stop) | Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}
