//! Analyses the whole library in the background, so that tempo and key are known before a track
//! is on a deck.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard};

use lumindeck_analysis::Facts;
use lumindeck_library::{Library, Stamp};
use thread_priority::{ThreadPriority, set_current_thread_priority};

use crate::analysis;
use crate::ipc::{AnalysedDto, AnalysisDto};

/// Tracks worked on at a time, if the computer has enough cores. More would be faster, but each
/// needs memory for a whole track, and the decks come first.
const MOST_WORKERS: usize = 4;
/// Of this many cores one is used.
const CORES_PER_WORKER: usize = 4;

/// Hears what has been done so far, and what was found in the track that was just finished.
type Tell = Box<dyn Fn(AnalysisDto) + Send + Sync>;

pub struct Queue(Arc<Shared>);

struct Shared {
    library: Arc<Library>,
    tell: Tell,
    state: Mutex<State>,
    /// There may be something to do, or it is time to stop.
    changed: Condvar,
}

#[derive(Default)]
struct State {
    waiting: VecDeque<(PathBuf, Stamp)>,
    busy: HashSet<PathBuf>,
    /// Files that could not be read. They are left alone until they change or the app restarts.
    unreadable: HashMap<PathBuf, Stamp>,
    /// Finished since there was last nothing to do.
    done: usize,
    paused: bool,
    stopped: bool,
}

impl State {
    fn progress(&self) -> AnalysisDto {
        let left = self.waiting.len() + self.busy.len();
        AnalysisDto {
            done: if left == 0 { 0 } else { self.done },
            total: if left == 0 { 0 } else { self.done + left },
            paused: self.paused,
            track: None,
        }
    }
}

enum Outcome {
    Found(Facts),
    /// The file has changed or is not there. The next scan sorts it out.
    Moved,
    Unreadable,
}

impl Queue {
    pub fn start(library: Arc<Library>, tell: Tell) -> Result<Self, String> {
        let queue = Self(Arc::new(Shared {
            library,
            tell,
            state: Mutex::default(),
            changed: Condvar::new(),
        }));
        let cores = std::thread::available_parallelism().map_or(1, usize::from);
        for _ in 0..(cores / CORES_PER_WORKER).clamp(1, MOST_WORKERS) {
            let shared = Arc::clone(&queue.0);
            std::thread::Builder::new()
                .name("lumindeck-library".into())
                .spawn(move || shared.work())
                .map_err(|e| format!("The library cannot be analysed: {e}"))?;
        }
        Ok(queue)
    }

    /// Works on what the library has now. To be called whenever its tracks have changed.
    pub fn refill(&self) -> Result<(), String> {
        let todo = self.0.library.unanalysed().map_err(|e| e.to_string())?;
        let mut state = self.0.state()?;
        let known: HashMap<&PathBuf, &Stamp> = todo.iter().map(|(p, s)| (p, s)).collect();
        state
            .unreadable
            .retain(|path, stamp| known.get(path) == Some(&&*stamp));
        let waiting = todo
            .iter()
            .filter(|(path, _)| !state.unreadable.contains_key(path) && !state.busy.contains(path))
            .cloned()
            .collect();
        state.waiting = waiting;
        self.0.announce(&mut state, None);
        self.0.changed.notify_all();
        Ok(())
    }

    /// Stops after the tracks being worked on, or carries on. Returns how far it is.
    pub fn pause(&self, paused: bool) -> Result<AnalysisDto, String> {
        let mut state = self.0.state()?;
        state.paused = paused;
        self.0.changed.notify_all();
        Ok(state.progress())
    }

    pub fn unreadable(&self) -> HashSet<PathBuf> {
        self.0
            .state()
            .map(|state| state.unreadable.keys().cloned().collect())
            .unwrap_or_default()
    }
}

impl Drop for Queue {
    fn drop(&mut self) {
        if let Ok(mut state) = self.0.state() {
            state.stopped = true;
        }
        self.0.changed.notify_all();
    }
}

impl Shared {
    fn state(&self) -> Result<MutexGuard<'_, State>, String> {
        self.state
            .lock()
            .map_err(|_| "The analysis has stopped; restart the app".into())
    }

    /// Called with the state held, so that what is said last is what is true.
    fn announce(&self, state: &mut State, track: Option<AnalysedDto>) {
        let progress = state.progress();
        if progress.total == 0 {
            state.done = 0;
        }
        (self.tell)(AnalysisDto { track, ..progress });
    }

    fn work(&self) {
        if let Err(e) = set_current_thread_priority(ThreadPriority::Min) {
            // At full priority it could take time from the decks.
            eprintln!("Library analysis: {e:?}");
            return;
        }
        while let Some((path, stamp)) = self.next() {
            // A fault in here must not end the thread.
            let outcome = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                self.examine(&path, stamp)
            }))
            .unwrap_or(Outcome::Unreadable);
            let Ok(mut state) = self.state() else { return };
            state.busy.remove(&path);
            state.done += 1;
            let track = match outcome {
                Outcome::Moved => None,
                Outcome::Found(facts) => Some(AnalysedDto::new(&path, Some(&facts))),
                Outcome::Unreadable => {
                    let track = AnalysedDto::new(&path, None);
                    state.unreadable.insert(path, stamp);
                    Some(track)
                }
            };
            self.announce(&mut state, track);
        }
    }

    /// Waits for the next track. `None` when it is time to stop.
    fn next(&self) -> Option<(PathBuf, Stamp)> {
        let mut state = self.state().ok()?;
        loop {
            if state.stopped {
                return None;
            }
            if !state.paused
                && let Some(next) = state.waiting.pop_front()
            {
                state.busy.insert(next.0.clone());
                return Some(next);
            }
            state = self.changed.wait(state).ok()?;
        }
    }

    fn examine(&self, path: &Path, stamp: Stamp) -> Outcome {
        if Stamp::of(path) != Some(stamp) {
            return Outcome::Moved;
        }
        // A deck may have been first.
        if let Ok(Some(saved)) = self.library.analysis(path, stamp) {
            return Outcome::Found(saved.facts);
        }
        let Some((bins, facts)) = analysis::of_file(path) else {
            return if Stamp::of(path) == Some(stamp) {
                Outcome::Unreadable
            } else {
                Outcome::Moved
            };
        };
        // It was replaced while it was being read, so this is not what it holds now.
        if Stamp::of(path) != Some(stamp) {
            return Outcome::Moved;
        }
        if let Err(e) = self.library.save_analysis(path, stamp, &bins, &facts) {
            eprintln!("Library analysis: {e}");
        }
        Outcome::Found(facts)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumindeck_library::LocalFolder;
    use std::sync::mpsc::{Receiver, channel};
    use std::time::Duration;

    const SOON: Duration = Duration::from_secs(30);

    /// Everything up to the moment when there is nothing left to do.
    fn until_done(heard: &Receiver<AnalysisDto>) -> Vec<AnalysisDto> {
        let mut all = Vec::new();
        loop {
            let progress = heard.recv_timeout(SOON).unwrap();
            let last = progress.total == 0;
            all.push(progress);
            if last {
                return all;
            }
        }
    }

    #[test]
    fn the_library_is_analysed_once_and_a_broken_file_is_left_alone() {
        let place = std::env::temp_dir().join(format!("lumindeck-queue-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&place);
        let music = place.join("music");
        std::fs::create_dir_all(&music).unwrap();
        // Made here: the ones in the repository's folder only exist where someone made them.
        let fixtures = place.join("fixtures");
        lumindeck_fixtures::generate_all(&fixtures).unwrap();
        let fixture = |name: &str| fixtures.join(name);
        std::fs::copy(fixture("click_120bpm.wav"), music.join("click.wav")).unwrap();
        std::fs::copy(fixture("key_a_minor.wav"), music.join("chord.wav")).unwrap();
        std::fs::write(music.join("broken.mp3"), "this is not music").unwrap();
        let library = Arc::new(Library::open(&place.join("library.db")).unwrap());
        library.add_folder(&music).unwrap();
        let scan = || {
            library
                .scan(&LocalFolder(music.clone()), |_, _| ())
                .unwrap()
        };
        scan();

        let (tell, heard) = channel();
        let tell = Mutex::new(tell);
        let queue = Queue::start(
            Arc::clone(&library),
            Box::new(move |progress| {
                let _ = tell.lock().unwrap().send(progress);
            }),
        )
        .unwrap();

        // Nothing happens while it is paused.
        assert!(queue.pause(true).unwrap().paused);
        queue.refill().unwrap();
        let first = heard.recv_timeout(SOON).unwrap();
        assert_eq!((first.done, first.total, first.paused), (0, 3, true));
        assert!(heard.recv_timeout(Duration::from_millis(200)).is_err());
        queue.pause(false).unwrap();

        let all = until_done(&heard);
        let found = |name: &str| {
            let track = |p: &AnalysisDto| {
                p.track
                    .clone()
                    .filter(|t| t.path == music.join(name).to_string_lossy())
            };
            all.iter().find_map(track).unwrap()
        };
        assert!((found("click.wav").bpm.unwrap() - 120.0).abs() < 0.05);
        let key = found("chord.wav").key.unwrap();
        assert_eq!((key.tonic, key.minor), (9, true));
        assert!(found("broken.mp3").unreadable && !found("click.wav").unreadable);
        assert_eq!(
            queue.unreadable(),
            HashSet::from([music.join("broken.mp3")])
        );

        // What a deck would have saved.
        let path = music.join("click.wav");
        let saved = library.analysis(&path, Stamp::of(&path).unwrap());
        let (bins, facts) = analysis::of_file(&path).unwrap();
        let saved = saved.unwrap().unwrap();
        assert_eq!((saved.bins, saved.facts), (bins, facts));

        // Nothing is left to do, not even the broken one, until that changes.
        queue.refill().unwrap();
        assert_eq!(until_done(&heard).len(), 1);
        std::fs::copy(fixture("click_128bpm.wav"), music.join("broken.wav")).unwrap();
        std::fs::remove_file(music.join("broken.mp3")).unwrap();
        scan();
        queue.refill().unwrap();
        assert!(queue.unreadable().is_empty());
        let all = until_done(&heard);
        let track = all.iter().find_map(|p| p.track.clone()).unwrap();
        assert!((track.bpm.unwrap() - 128.0).abs() < 0.05);
        drop(queue);
        // The workers let go of the file once they have heard.
        while Arc::strong_count(&library) > 1 {
            std::thread::sleep(Duration::from_millis(5));
        }
        drop(library);
        let _ = std::fs::remove_dir_all(&place);
    }
}
