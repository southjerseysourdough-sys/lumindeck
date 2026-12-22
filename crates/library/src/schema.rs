//! The tables, as a list of steps. SQLite keeps the number of steps a file has had
//! (`user_version`), so an old file catches up and a new one gets them all.

use rusqlite::{Connection, TransactionBehavior};

/// Only ever add to this list: files in use have run the earlier steps.
const STEPS: &[&str] = &[
    // 1: the analysis of a file, replaced when the file changes.
    "CREATE TABLE analysis (
        path        TEXT PRIMARY KEY NOT NULL,
        size        INTEGER NOT NULL,
        modified_ns INTEGER NOT NULL,
        version     INTEGER NOT NULL,
        waveform    BLOB NOT NULL,
        bpm         REAL,
        beats       BLOB,
        first_bar   INTEGER,
        key_tonic   INTEGER,
        key_minor   INTEGER,
        loudness    REAL
    ) STRICT;",
    // 2: hot cues, in seconds, which outlive changes to the file.
    "CREATE TABLE hot_cues (
        path    TEXT NOT NULL,
        slot    INTEGER NOT NULL,
        seconds REAL NOT NULL,
        PRIMARY KEY (path, slot)
    ) STRICT, WITHOUT ROWID;",
    // 3: a hot cue can be a loop, which has an end.
    "ALTER TABLE hot_cues ADD COLUMN end_seconds REAL;",
    // 4: the DJ's folders and the tracks in them. The index spares the track list from reading past
    // the waveforms to get at the tempo and key.
    "CREATE TABLE folders (path TEXT PRIMARY KEY NOT NULL) STRICT, WITHOUT ROWID;
    CREATE TABLE tracks (
        id          INTEGER PRIMARY KEY,
        path        TEXT NOT NULL UNIQUE,
        size        INTEGER NOT NULL,
        modified_ns INTEGER NOT NULL,
        title       TEXT NOT NULL,
        artist      TEXT,
        album       TEXT,
        genre       TEXT,
        seconds     REAL,
        added       INTEGER NOT NULL,
        missing     INTEGER NOT NULL DEFAULT 0
    ) STRICT;
    CREATE INDEX analysis_facts
        ON analysis (path, size, modified_ns, version, bpm, key_tonic, key_minor);",
    // 5: stars, 1 to 5. By path like the hot cues, so they are there again if a folder comes back.
    "CREATE TABLE ratings (
        path  TEXT PRIMARY KEY NOT NULL,
        stars INTEGER NOT NULL
    ) STRICT, WITHOUT ROWID;",
    // 6: crates. Number 0 is for the tracks to play next. A number is never used again, so nothing
    // that still means a deleted crate ends up in a new one.
    "CREATE TABLE crates (
        id   INTEGER PRIMARY KEY AUTOINCREMENT,
        name TEXT NOT NULL
    ) STRICT;
    INSERT INTO crates (id, name) VALUES (0, '');
    CREATE TABLE crate_tracks (
        crate INTEGER NOT NULL,
        place INTEGER NOT NULL,
        path  TEXT NOT NULL,
        PRIMARY KEY (crate, path)
    ) STRICT, WITHOUT ROWID;",
    // 7: what has been played.
    "CREATE TABLE plays (
        id     INTEGER PRIMARY KEY,
        path   TEXT NOT NULL,
        title  TEXT NOT NULL,
        artist TEXT,
        at     INTEGER NOT NULL
    ) STRICT;",
    // 8: covers, made small. No picture means that the file has none.
    "CREATE TABLE covers (
        path        TEXT PRIMARY KEY,
        size        INTEGER NOT NULL,
        modified_ns INTEGER NOT NULL,
        jpeg        BLOB
    ) STRICT;",
];

/// Brings the file up to date. `false` if it has had steps this version does not know.
pub fn update(connection: &mut Connection) -> rusqlite::Result<bool> {
    // Locked from the start, so two copies of the app cannot both run a step.
    let transaction = connection.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let done: usize = transaction
        .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))?
        .try_into()
        .unwrap_or(usize::MAX);
    let Some(todo) = STEPS.get(done..) else {
        return Ok(false);
    };
    for step in todo {
        transaction.execute_batch(step)?;
    }
    transaction.pragma_update(None, "user_version", STEPS.len() as i64)?;
    transaction.commit()?;
    Ok(true)
}
