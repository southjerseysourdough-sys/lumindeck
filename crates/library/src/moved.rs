//! Files that were moved or renamed. Everything the library knows about one goes with it.

use std::collections::HashMap;
use std::path::Path;

use rusqlite::{Transaction, params};

use crate::{Library, LibraryError, Stamp};

impl Library {
    /// Looks which of these new files are known ones in a new place, and tells how many are.
    ///
    /// Moving a file changes neither its size nor the time it was last changed, which Windows keeps to
    /// a ten millionth of a second. Files from one archive can agree on both, as stems of one song do.
    /// Then the name decides, and if that does not either, they count as new.
    pub(crate) fn recognise(&self, new: &[(&str, Stamp)]) -> Result<usize, LibraryError> {
        if new.is_empty() {
            return Ok(0);
        }
        let mut by_stamp: HashMap<Stamp, (Vec<&str>, Vec<Old>)> = HashMap::new();
        for (path, stamp) in new {
            by_stamp.entry(*stamp).or_default().0.push(path);
        }
        {
            // The analysis also remembers files of folders that were taken out of the library.
            let connection = self.connection()?;
            let mut query = connection.prepare_cached(
                "SELECT path, size, modified_ns, NOT missing FROM tracks
                 UNION ALL SELECT path, size, modified_ns, 0 FROM analysis INDEXED BY analysis_facts
                 WHERE path NOT IN (SELECT path FROM tracks)",
            )?;
            let rows = query.query_map([], |row| {
                let stamp = Stamp {
                    size: row.get(1)?,
                    modified_ns: row.get(2)?,
                };
                let old = Old {
                    path: row.get(0)?,
                    recent: row.get(3)?,
                };
                Ok((old, stamp))
            })?;
            for row in rows {
                let (old, stamp) = row?;
                if let Some((_, all)) = by_stamp.get_mut(&stamp) {
                    all.push(old);
                }
            }
        }
        let mut moves = Vec::new();
        for (mut new, mut old) in by_stamp.into_values() {
            old.retain(|old| is_gone(Path::new(&old.path)));
            new.retain(|path| {
                let name = Path::new(path).file_name();
                let same = |old: &Old| Path::new(&old.path).file_name() == name;
                let Some(at) = the_one(&old, same) else {
                    return true;
                };
                moves.push((old.swap_remove(at).path, *path));
                false
            });
            if let [new] = new.as_slice()
                && let Some(at) = the_one(&old, |_| true)
            {
                moves.push((old.swap_remove(at).path, *new));
            }
        }
        if moves.is_empty() {
            return Ok(0);
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        for (old, new) in &moves {
            rename(&transaction, old, new)?;
        }
        transaction.commit()?;
        Ok(moves.len())
    }
}

/// A place where a file is known from.
struct Old {
    path: String,
    /// It was still there last time.
    recent: bool,
}

/// The only one that fits. Those that were there last time go before those that have long gone.
fn the_one(all: &[Old], fits: impl Fn(&Old) -> bool) -> Option<usize> {
    let only = |recent: bool| {
        let mut found = (0..all.len()).filter(|&i| fits(&all[i]) && (all[i].recent || !recent));
        found.next().filter(|_| found.next().is_none())
    };
    only(true).or_else(|| only(false))
}

/// `false` for a file on a drive that is not there now, or in a folder that may not be opened: that one
/// was copied, not moved.
fn is_gone(path: &Path) -> bool {
    let drive = path.ancestors().last();
    matches!(path.try_exists(), Ok(false)) && drive.is_some_and(Path::exists)
}

fn rename(transaction: &Transaction<'_>, old: &str, new: &str) -> rusqlite::Result<()> {
    let both = params![old, new];
    transaction.execute(
        "UPDATE OR IGNORE tracks SET path = ?2 WHERE path = ?1",
        both,
    )?;
    transaction.execute(
        "UPDATE OR REPLACE analysis SET path = ?2 WHERE path = ?1",
        both,
    )?;
    transaction.execute(
        "UPDATE OR REPLACE covers SET path = ?2 WHERE path = ?1",
        both,
    )?;
    // Hot cues set in the new place already are the ones that count.
    transaction.execute(
        "UPDATE hot_cues SET path = ?2 WHERE path = ?1
         AND NOT EXISTS (SELECT 1 FROM hot_cues WHERE path = ?2)",
        both,
    )?;
    transaction.execute(
        "UPDATE OR IGNORE ratings SET path = ?2 WHERE path = ?1",
        both,
    )?;
    transaction.execute(
        "UPDATE OR IGNORE crate_tracks SET path = ?2 WHERE path = ?1",
        both,
    )?;
    transaction.execute("DELETE FROM crate_tracks WHERE path = ?1", [old])?;
    transaction.execute("UPDATE plays SET path = ?2 WHERE path = ?1", both)?;
    Ok(())
}
