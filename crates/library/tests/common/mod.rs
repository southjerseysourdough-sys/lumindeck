use std::path::Path;

/// What takes each step of the schema back, from step 2 on.
const UNDO: &[&str] = &[
    "DROP TABLE hot_cues;",
    "ALTER TABLE hot_cues DROP COLUMN end_seconds;",
    "DROP TABLE folders; DROP TABLE tracks; DROP INDEX analysis_facts;",
    "DROP TABLE ratings;",
    "DROP TABLE crates; DROP TABLE crate_tracks;",
    "DROP TABLE plays;",
    "DROP TABLE covers;",
];

/// Makes a library file what it was when only so many steps existed.
pub fn go_back(db: &Path, steps: usize) {
    let raw = rusqlite::Connection::open(db).unwrap();
    let done: usize = raw
        .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
        .unwrap()
        .try_into()
        .unwrap();
    assert_eq!(done, UNDO.len() + 1, "a new step needs its way back here");
    for undo in UNDO[steps - 1..].iter().rev() {
        raw.execute_batch(undo).unwrap();
    }
    raw.pragma_update(None, "user_version", steps as i64)
        .unwrap();
}
