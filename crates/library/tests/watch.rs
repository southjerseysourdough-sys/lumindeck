#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::io::Write;
use std::path::PathBuf;
use std::sync::mpsc::{Receiver, channel};
use std::time::Duration;

use lumindeck_library::FolderWatch;

const SOON: Duration = Duration::from_secs(10);
const QUIET: Duration = Duration::from_millis(1800);

/// A folder of its own for each test, with `music/sub/a.mp3` in it, being watched.
struct Place {
    root: PathBuf,
    music: PathBuf,
    changes: Receiver<()>,
    watch: FolderWatch,
}

impl Place {
    fn new(name: &str) -> Self {
        let root =
            std::env::temp_dir().join(format!("lumindeck-watch-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let music = root.join("music");
        std::fs::create_dir_all(music.join("sub")).unwrap();
        std::fs::write(music.join("sub/a.mp3"), "a").unwrap();
        std::fs::write(music.join("notes.txt"), "a").unwrap();
        let (tell, changes) = channel();
        let watch = FolderWatch::start(move || {
            let _ = tell.send(());
        })
        .unwrap();
        watch.set_folders(vec![music.clone()]);
        std::thread::sleep(Duration::from_millis(300));
        Self {
            root,
            music,
            changes,
            watch,
        }
    }

    fn heard(&self, what: &str) {
        self.changes
            .recv_timeout(SOON)
            .unwrap_or_else(|_| panic!("nothing heard of {what}"));
    }

    fn heard_once(&self, what: &str) {
        self.heard(what);
        self.silent(&format!("{what} was reported twice"));
    }

    fn silent(&self, otherwise: &str) {
        assert!(self.changes.recv_timeout(QUIET).is_err(), "{otherwise}");
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        self.watch.set_folders(Vec::new());
        let _ = std::fs::remove_dir_all(&self.root);
    }
}

#[test]
fn a_slow_copy_is_one_change_heard_of_at_its_end() {
    let place = Place::new("copy");
    let mut file = std::fs::File::create(place.music.join("sub/b.mp3")).unwrap();
    for _ in 0..8 {
        file.write_all(&[0; 4096]).unwrap();
        file.sync_all().unwrap();
        std::thread::sleep(Duration::from_millis(250));
        assert!(
            place.changes.try_recv().is_err(),
            "reported while it was still being copied"
        );
    }
    drop(file);
    place.heard_once("a new file");
}

#[test]
fn renamed_folders_and_deleted_files_are_changes() {
    let place = Place::new("rename");
    std::fs::rename(place.music.join("sub"), place.music.join("Vol. 2")).unwrap();
    place.heard_once("a renamed folder");
    std::fs::remove_file(place.music.join("Vol. 2/a.mp3")).unwrap();
    place.heard_once("a deleted file");
}

#[test]
fn reading_a_track_or_editing_something_else_is_not_a_change() {
    let place = Place::new("other");
    std::fs::read(place.music.join("sub/a.mp3")).unwrap();
    std::fs::write(place.music.join("notes.txt"), "b").unwrap();
    place.silent("reported what does not matter");
}

/// As when a drive is unplugged and comes back.
#[test]
fn a_folder_can_go_away_and_come_back() {
    let place = Place::new("away");
    let away = place.root.join("away");
    std::fs::rename(&place.music, &away).unwrap();
    place.heard("a folder that went away");
    while place.changes.recv_timeout(QUIET).is_ok() {}
    std::fs::rename(&away, &place.music).unwrap();
    place.heard("a folder that came back");
    while place.changes.recv_timeout(QUIET).is_ok() {}
    std::fs::write(place.music.join("b.mp3"), "b").unwrap();
    place.heard("a file in a folder that came back");
}

#[test]
fn a_removed_folder_is_no_longer_watched() {
    let place = Place::new("removed");
    place.watch.set_folders(Vec::new());
    std::thread::sleep(Duration::from_millis(300));
    std::fs::write(place.music.join("b.mp3"), "b").unwrap();
    place.silent("reported a folder that was removed");
}
