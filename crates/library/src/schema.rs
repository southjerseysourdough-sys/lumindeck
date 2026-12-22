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
