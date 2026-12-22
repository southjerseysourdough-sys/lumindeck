//! Crates: lists of tracks in an order of the DJ's own. One is always there, for what comes next.

use rusqlite::params;

use crate::{Library, LibraryError};

/// The crate for the tracks to play next. It cannot be renamed or deleted.
pub const PREPARE: i64 = 0;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Crate {
    pub id: i64,
    pub name: String,
    /// In order. A track that is not in the library now keeps its place.
    pub paths: Vec<String>,
}

impl Library {
    /// All crates, [`PREPARE`] first and the others in the order they were made.
    pub fn crates(&self) -> Result<Vec<Crate>, LibraryError> {
        let connection = self.connection()?;
        let mut query = connection.prepare_cached("SELECT id, name FROM crates ORDER BY id")?;
        let rows = query.query_map([], |row| {
            Ok(Crate {
                id: row.get(0)?,
                name: row.get(1)?,
                paths: Vec::new(),
            })
        })?;
        let mut crates = rows.collect::<Result<Vec<_>, _>>()?;
        let mut query = connection
            .prepare_cached("SELECT crate, path FROM crate_tracks ORDER BY crate, place")?;
        let rows = query.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get(1)?)))?;
        for row in rows {
            let (id, path) = row?;
            if let Ok(at) = crates.binary_search_by_key(&id, |c| c.id) {
                crates[at].paths.push(path);
            }
        }
        Ok(crates)
    }

    /// Makes an empty crate and gives its number.
    pub fn add_crate(&self, name: &str) -> Result<i64, LibraryError> {
        let connection = self.connection()?;
        connection
            .prepare_cached("INSERT INTO crates (name) VALUES (?1)")?
            .execute([name])?;
        Ok(connection.last_insert_rowid())
    }

    pub fn rename_crate(&self, id: i64, name: &str) -> Result<(), LibraryError> {
        self.connection()?
            .prepare_cached("UPDATE crates SET name = ?2 WHERE id = ?1 AND id <> ?3")?
            .execute(params![id, name, PREPARE])?;
        Ok(())
    }

    /// Deletes a crate. The tracks in it stay in the library.
    pub fn remove_crate(&self, id: i64) -> Result<(), LibraryError> {
        if id == PREPARE {
            return Ok(());
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM crate_tracks WHERE crate = ?1", [id])?;
        transaction.execute("DELETE FROM crates WHERE id = ?1", [id])?;
        Ok(transaction.commit()?)
    }

    /// Puts exactly these tracks into a crate, in this order. A crate that is gone stays gone.
    pub fn fill_crate(&self, id: i64, paths: &[String]) -> Result<(), LibraryError> {
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM crate_tracks WHERE crate = ?1", [id])?;
        {
            // A track is in a crate once, at the first place it is given.
            let mut insert = transaction.prepare_cached(
                "INSERT OR IGNORE INTO crate_tracks (crate, place, path)
                 SELECT id, ?2, ?3 FROM crates WHERE id = ?1",
            )?;
            for (place, path) in paths.iter().enumerate() {
                insert.execute(params![id, place as i64, path])?;
            }
        }
        Ok(transaction.commit()?)
    }
}
