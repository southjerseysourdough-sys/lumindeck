//! What has been played, and when.

use std::path::Path;

use rusqlite::params;

use crate::{Library, LibraryError, key, now};

/// How many of the latest plays are given out. All of them are kept.
const LATEST: i64 = 5_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Play {
    pub id: i64,
    pub path: String,
    /// As they were then, for tracks that have left the library.
    pub title: String,
    pub artist: Option<String>,
    /// In seconds since 1970.
    pub at: i64,
}

impl Library {
    /// Notes that a track is being played now.
    pub fn add_play(
        &self,
        path: &Path,
        title: &str,
        artist: Option<&str>,
    ) -> Result<Play, LibraryError> {
        let (path, at) = (key(path)?, now());
        let connection = self.connection()?;
        connection
            .prepare_cached("INSERT INTO plays (path, title, artist, at) VALUES (?1, ?2, ?3, ?4)")?
            .execute(params![path, title, artist, at])?;
        Ok(Play {
            id: connection.last_insert_rowid(),
            path: path.into(),
            title: title.into(),
            artist: artist.map(Into::into),
            at,
        })
    }

    /// The latest plays, the last one first.
    pub fn plays(&self) -> Result<Vec<Play>, LibraryError> {
        let connection = self.connection()?;
        let mut query = connection.prepare_cached(
            "SELECT id, path, title, artist, at FROM plays ORDER BY id DESC LIMIT ?1",
        )?;
        let rows = query.query_map([LATEST], |row| {
            Ok(Play {
                id: row.get(0)?,
                path: row.get(1)?,
                title: row.get(2)?,
                artist: row.get(3)?,
                at: row.get(4)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn remove_play(&self, id: i64) -> Result<(), LibraryError> {
        self.connection()?
            .prepare_cached("DELETE FROM plays WHERE id = ?1")?
            .execute([id])?;
        Ok(())
    }
}
