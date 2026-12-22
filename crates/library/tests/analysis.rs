#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::{Path, PathBuf};
use std::sync::Arc;

use lumindeck_analysis::{Facts, Key, Tempo};
use lumindeck_library::{Library, LibraryError, Saved, Stamp};

/// A folder of its own per test, removed at the end.
struct Folder(PathBuf);

impl Folder {
    fn new(name: &str) -> Self {
        let path = std::env::temp_dir().join(format!("lumindeck-{name}-{}", std::process::id()));
        std::fs::create_dir_all(&path).unwrap();
        Self(path)
    }

    fn track(&self, name: &str, content: &[u8]) -> (PathBuf, Stamp) {
        let path = self.0.join(name);
        std::fs::write(&path, content).unwrap();
        let stamp = Stamp::of(&path).unwrap();
        (path, stamp)
    }

    fn db(&self) -> PathBuf {
        self.0.join("made/on/demand/library.db")
    }
}

impl Drop for Folder {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn full() -> Saved {
    Saved {
        bins: vec![[1, 2, 3], [255, 0, 128]],
        facts: Facts {
            tempo: Some(Tempo {
                bpm: 125.95,
                beats: vec![0.1, 0.576_369_5, 1.052_739],
                first_bar: 2,
            }),
            key: Some(Key {
                tonic: 9,
                minor: true,
            }),
            loudness: Some(-8.52),
        },
    }
}

fn save(library: &Library, path: &Path, stamp: Stamp, saved: &Saved) {
    library
        .save_analysis(path, stamp, &saved.bins, &saved.facts)
        .unwrap();
}

#[test]
fn an_analysis_comes_back_exactly_after_a_restart() {
    let folder = Folder::new("exact");
    let (a, a_stamp) = folder.track("Björk – 音楽.wav", b"a");
    let (b, b_stamp) = folder.track("nothing to say.wav", b"b");
    let empty = Saved {
        bins: vec![],
        facts: Facts::default(),
    };
    {
        let library = Library::open(&folder.db()).unwrap();
        assert_eq!(library.analysis(&a, a_stamp).unwrap(), None);
        save(&library, &a, a_stamp, &full());
        save(&library, &b, b_stamp, &empty);
    }
    let library = Library::open(&folder.db()).unwrap();
    assert_eq!(library.analysis(&a, a_stamp).unwrap(), Some(full()));
    // "Nothing found" is an answer too and must not be worked out again.
    assert_eq!(library.analysis(&b, b_stamp).unwrap(), Some(empty));
}

#[test]
fn a_changed_file_is_not_mistaken_for_the_old_one() {
    let folder = Folder::new("changed");
    let library = Library::open(&folder.db()).unwrap();
    let (path, stamp) = folder.track("track.wav", b"first");
    save(&library, &path, stamp, &full());

    let (_, longer) = folder.track("track.wav", b"second take");
    assert_eq!(library.analysis(&path, longer).unwrap(), None);

    let mut other = full();
    other.facts.key = None;
    save(&library, &path, longer, &other);
    assert_eq!(library.analysis(&path, longer).unwrap(), Some(other));
    assert_eq!(library.analysis(&path, stamp).unwrap(), None);

    assert_eq!(Stamp::of(&folder.0.join("missing.wav")), None);
}

#[test]
fn files_from_the_future_and_broken_files_are_refused_and_left_alone() {
    let folder = Folder::new("refused");
    drop(Library::open(&folder.db()).unwrap());
    let raw = rusqlite::Connection::open(folder.db()).unwrap();
    raw.pragma_update(None, "user_version", 999).unwrap();
    drop(raw);
    let error = Library::open(&folder.db()).unwrap_err();
    assert!(matches!(error, LibraryError::Newer(_)), "{error}");

    let (broken, _) = folder.track("broken.db", &[7; 5_000]);
    let error = Library::open(&broken).unwrap_err();
    assert!(matches!(error, LibraryError::Open { .. }), "{error}");
    assert_eq!(std::fs::read(&broken).unwrap(), [7; 5_000]);
}

#[test]
fn damaged_rows_count_as_missing() {
    let folder = Folder::new("damaged");
    let library = Library::open(&folder.db()).unwrap();
    let (path, stamp) = folder.track("track.wav", b"x");
    let raw = rusqlite::Connection::open(folder.db()).unwrap();
    for damage in ["waveform = x'0102'", "beats = x'01'", "first_bar = 3"] {
        save(&library, &path, stamp, &full());
        raw.execute(&format!("UPDATE analysis SET {damage}"), [])
            .unwrap();
        assert_eq!(library.analysis(&path, stamp).unwrap(), None, "{damage}");
    }
}

#[test]
fn decks_and_a_second_copy_of_the_app_can_write_at_once() {
    let folder = Folder::new("together");
    let copies = [(); 2].map(|()| Arc::new(Library::open(&folder.db()).unwrap()));
    let tracks: Vec<_> = (0..40)
        .map(|n| folder.track(&format!("{n}.wav"), b"x"))
        .collect();
    std::thread::scope(|scope| {
        for (n, (path, stamp)) in tracks.iter().enumerate() {
            let library = &copies[n % 2];
            scope.spawn(move || save(library, path, *stamp, &full()));
        }
    });
    for (path, stamp) in &tracks {
        assert_eq!(copies[0].analysis(path, *stamp).unwrap(), Some(full()));
    }
}
