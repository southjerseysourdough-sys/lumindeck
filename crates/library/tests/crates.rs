#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use lumindeck_library::{Library, PREPARE};

fn paths(names: &[&str]) -> Vec<String> {
    names.iter().map(|n| (*n).into()).collect()
}

#[test]
fn crates_keep_their_order_and_one_is_always_there() {
    let folder = std::env::temp_dir().join(format!("lumindeck-crates-{}", std::process::id()));
    let db = folder.join("library.db");
    let library = Library::open(&db).unwrap();
    let all = library.crates().unwrap();
    assert_eq!((all.len(), all[0].id), (1, PREPARE));
    let a = library.add_crate("Friday").unwrap();
    let b = library.add_crate("Slow").unwrap();
    library.fill_crate(a, &paths(&["z", "y", "x"])).unwrap();
    library.fill_crate(b, &paths(&["y"])).unwrap();
    library.fill_crate(PREPARE, &paths(&["x"])).unwrap();
    library
        .fill_crate(a, &paths(&["x", "z", "x", "w"]))
        .unwrap();
    library.rename_crate(a, "Saturday").unwrap();
    drop(library);

    let library = Library::open(&db).unwrap();
    let all = library.crates().unwrap();
    assert_eq!(all[1].name, "Saturday");
    assert_eq!(all[1].paths, paths(&["x", "z", "w"]));
    assert_eq!(all[2].paths, paths(&["y"]));

    library.remove_crate(b).unwrap();
    library.fill_crate(b, &paths(&["y"])).unwrap();
    library.remove_crate(PREPARE).unwrap();
    library.rename_crate(PREPARE, "Mine").unwrap();
    assert!(library.add_crate("New").unwrap() > b);
    let all = library.crates().unwrap();
    assert_eq!(all.len(), 3);
    assert_eq!((all[0].name.as_str(), &all[0].paths), ("", &paths(&["x"])));
    assert!(all[2].paths.is_empty());
    drop(library);
    let _ = std::fs::remove_dir_all(&folder);
}
