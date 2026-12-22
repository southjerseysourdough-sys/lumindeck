//! Hot cues, kept per file. Unlike an analysis they are the DJ's own work, so they stay when the
//! file changes: rewriting its tags must not lose them.

use std::path::Path;

use rusqlite::params;

use crate::{Library, LibraryError};

/// Hot cues per track.
pub const HOT_CUES: usize = 8;

/// A place in a track, or a loop if it has an end. In seconds from the start of the file.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct HotCue {
    pub seconds: f64,
    pub end: Option<f64>,
}

impl Library {
    /// The hot cues of a file.
    pub fn hot_cues(&self, path: &Path) -> Result<[Option<HotCue>; HOT_CUES], LibraryError> {
        let mut cues = [None; HOT_CUES];
        let path = key(path)?;
        let connection = self.connection()?;
        let mut query = connection
            .prepare_cached("SELECT slot, seconds, end_seconds FROM hot_cues WHERE path = ?1")?;
        let rows = query.query_map([path], |row| {
            let cue = HotCue {
                seconds: row.get(1)?,
                end: row.get(2)?,
            };
            Ok((row.get::<_, i64>(0)?, cue))
        })?;
        for row in rows {
            let (slot, saved) = row?;
            if let Some(cue) = usize::try_from(slot).ok().and_then(|s| cues.get_mut(s)) {
                *cue = Some(saved);
            }
        }
        Ok(cues)
    }

    /// Sets a hot cue, or clears it with `None`.
    pub fn set_hot_cue(
        &self,
        path: &Path,
        slot: usize,
        cue: Option<HotCue>,
    ) -> Result<(), LibraryError> {
        let path = key(path)?;
        let slot = slot as i64;
        let connection = self.connection()?;
        match cue {
            Some(cue) => connection
                .prepare_cached(
                    "INSERT OR REPLACE INTO hot_cues (path, slot, seconds, end_seconds)
                     VALUES (?1, ?2, ?3, ?4)",
                )?
                .execute(params![path, slot, cue.seconds, cue.end])?,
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
