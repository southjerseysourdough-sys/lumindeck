#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::path::Path;

use lumindeck_library::Library;

#[test]
fn plays_are_kept_the_last_one_first() {
    let folder = std::env::temp_dir().join(format!("lumindeck-plays-{}", std::process::id()));
    let db = folder.join("library.db");
    let library = Library::open(&db).unwrap();
    assert!(library.plays().unwrap().is_empty());
    let (a, b) = (Path::new("C:/a.wav"), Path::new("C:/b.wav"));
    let first = library.add_play(a, "A", Some("Nina")).unwrap();
    let second = library.add_play(b, "B", None).unwrap();
    let third = library.add_play(a, "A", Some("Nina")).unwrap();
    assert!(first.at > 1_700_000_000);
    drop(library);
    let library = Library::open(&db).unwrap();
    library.remove_play(second.id).unwrap();
    assert_eq!(library.plays().unwrap(), [third, first]);
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}
