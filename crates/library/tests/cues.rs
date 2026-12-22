#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::Path;

use lumindeck_library::{HOT_CUES, HotCue, Library};

fn at(seconds: f64) -> Option<HotCue> {
    Some(HotCue { seconds, end: None })
}

#[test]
fn hot_cues_are_kept_per_file_and_can_be_moved_and_cleared() {
    let folder = std::env::temp_dir().join(format!("lumindeck-cues-{}", std::process::id()));
    let db = folder.join("library.db");
    let (a, b) = (Path::new("C:/a.wav"), Path::new("C:/b.wav"));
    {
        let library = Library::open(&db).unwrap();
        assert_eq!(library.hot_cues(a).unwrap(), [None; HOT_CUES]);
        library.set_hot_cue(a, 0, at(1.5)).unwrap();
        library.set_hot_cue(a, 7, at(61.123_456_789)).unwrap();
        library.set_hot_cue(b, 0, at(9.0)).unwrap();
        library.set_hot_cue(a, 0, at(2.5)).unwrap();
        let saved_loop = HotCue {
            seconds: 30.5,
            end: Some(34.25),
        };
        library.set_hot_cue(a, 5, Some(saved_loop)).unwrap();
        library.set_hot_cue(a, 3, at(3.0)).unwrap();
        library.set_hot_cue(a, 3, None).unwrap();
        library.set_hot_cue(a, 4, None).unwrap();
    }
    let library = Library::open(&db).unwrap();
    let mut wanted = [None; HOT_CUES];
    wanted[0] = at(2.5);
    wanted[5] = Some(HotCue {
        seconds: 30.5,
        end: Some(34.25),
    });
    wanted[7] = at(61.123_456_789);
    assert_eq!(library.hot_cues(a).unwrap(), wanted);
    assert_eq!(library.hot_cues(b).unwrap()[0], at(9.0));
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}

/// A file made by 0.3.0 has only the first step.
#[test]
fn a_file_from_0_3_0_gains_hot_cues() {
    let folder = std::env::temp_dir().join(format!("lumindeck-old-{}", std::process::id()));
    let db = folder.join("library.db");
    drop(Library::open(&db).unwrap());
    let raw = rusqlite::Connection::open(&db).unwrap();
    raw.execute_batch(
        "DROP TABLE hot_cues; DROP TABLE folders; DROP TABLE tracks;
         DROP INDEX analysis_facts; PRAGMA user_version = 1;",
    )
    .unwrap();
    drop(raw);
    let library = Library::open(&db).unwrap();
    library
        .set_hot_cue(Path::new("C:/a.wav"), 1, at(1.0))
        .unwrap();
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}

/// Development builds have written hot cues without an end.
#[test]
fn hot_cues_from_before_saved_loops_stay() {
    let folder = std::env::temp_dir().join(format!("lumindeck-two-{}", std::process::id()));
    let db = folder.join("library.db");
    let path = Path::new("C:/a.wav");
    let library = Library::open(&db).unwrap();
    library.set_hot_cue(path, 2, at(7.5)).unwrap();
    drop(library);
    let raw = rusqlite::Connection::open(&db).unwrap();
    raw.execute_batch(
        "ALTER TABLE hot_cues DROP COLUMN end_seconds; DROP TABLE folders; DROP TABLE tracks;
         DROP INDEX analysis_facts; PRAGMA user_version = 2;",
    )
    .unwrap();
    drop(raw);
    let library = Library::open(&db).unwrap();
    assert_eq!(library.hot_cues(path).unwrap()[2], at(7.5));
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}
