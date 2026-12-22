#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::Path;

use lumindeck_library::{HOT_CUES, Library};

#[test]
fn hot_cues_are_kept_per_file_and_can_be_moved_and_cleared() {
    let folder = std::env::temp_dir().join(format!("lumindeck-cues-{}", std::process::id()));
    let db = folder.join("library.db");
    let (a, b) = (Path::new("C:/a.wav"), Path::new("C:/b.wav"));
    {
        let library = Library::open(&db).unwrap();
        assert_eq!(library.hot_cues(a).unwrap(), [None; HOT_CUES]);
        library.set_hot_cue(a, 0, Some(1.5)).unwrap();
        library.set_hot_cue(a, 7, Some(61.123_456_789)).unwrap();
        library.set_hot_cue(b, 0, Some(9.0)).unwrap();
        library.set_hot_cue(a, 0, Some(2.5)).unwrap();
        library.set_hot_cue(a, 3, Some(3.0)).unwrap();
        library.set_hot_cue(a, 3, None).unwrap();
        library.set_hot_cue(a, 4, None).unwrap();
    }
    let library = Library::open(&db).unwrap();
    let mut wanted = [None; HOT_CUES];
    wanted[0] = Some(2.5);
    wanted[7] = Some(61.123_456_789);
    assert_eq!(library.hot_cues(a).unwrap(), wanted);
    assert_eq!(library.hot_cues(b).unwrap()[0], Some(9.0));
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
    raw.execute_batch("DROP TABLE hot_cues; PRAGMA user_version = 1;")
        .unwrap();
    drop(raw);
    let library = Library::open(&db).unwrap();
    library
        .set_hot_cue(Path::new("C:/a.wav"), 1, Some(1.0))
        .unwrap();
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}
