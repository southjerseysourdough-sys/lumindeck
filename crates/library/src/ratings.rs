//! Stars the DJ gives to tracks. They are kept here only: the files are never changed.

use std::path::Path;

use rusqlite::params;

use crate::{Library, LibraryError, key};

pub const MAX_STARS: u8 = 5;

impl Library {
    /// Gives a track up to [`MAX_STARS`] stars. 0 takes the rating away.
    pub fn rate(&self, path: &Path, stars: u8) -> Result<(), LibraryError> {
        let path = key(path)?;
        let connection = self.connection()?;
        if stars == 0 {
            connection
                .prepare_cached("DELETE FROM ratings WHERE path = ?1")?
                .execute([path])?;
        } else {
            connection
                .prepare_cached("INSERT OR REPLACE INTO ratings (path, stars) VALUES (?1, ?2)")?
                .execute(params![path, stars.min(MAX_STARS)])?;
        }
        Ok(())
    }
}
