//! Hot cues, kept per file. Unlike an analysis they are the DJ's own work, so they stay when the
//! file changes: rewriting its tags must not lose them.

use std::path::Path;

use rusqlite::params;

use crate::{Library, LibraryError};

/// Hot cues per track.
pub const HOT_CUES: usize = 8;

impl Library {
    /// Where the hot cues of a file are, in seconds from its start.
    pub fn hot_cues(&self, path: &Path) -> Result<[Option<f64>; HOT_CUES], LibraryError> {
        let mut cues = [None; HOT_CUES];
        let path = key(path)?;
        let connection = self.connection()?;
        let mut query =
            connection.prepare_cached("SELECT slot, seconds FROM hot_cues WHERE path = ?1")?;
        let rows = query.query_map([path], |row| {
            Ok((row.get::<_, i64>(0)?, row.get::<_, f64>(1)?))
        })?;
        for row in rows {
            let (slot, seconds) = row?;
            if let Some(cue) = usize::try_from(slot).ok().and_then(|s| cues.get_mut(s)) {
                *cue = Some(seconds);
            }
        }
        Ok(cues)
    }

    /// Sets a hot cue, or clears it with `None`.
    pub fn set_hot_cue(
        &self,
        path: &Path,
        slot: usize,
        seconds: Option<f64>,
    ) -> Result<(), LibraryError> {
        let path = key(path)?;
        let slot = slot as i64;
        let connection = self.connection()?;
        match seconds {
            Some(seconds) => connection
                .prepare_cached(
                    "INSERT OR REPLACE INTO hot_cues (path, slot, seconds) VALUES (?1, ?2, ?3)",
                )?
                .execute(params![path, slot, seconds])?,
            None => connection
                .prepare_cached("DELETE FROM hot_cues WHERE path = ?1 AND slot = ?2")?
                .execute(params![path, slot])?,
        };
        Ok(())
    }
}

fn key(path: &Path) -> Result<&str, LibraryError> {
    path.to_str().ok_or_else(|| LibraryError::Name(path.into()))
}
