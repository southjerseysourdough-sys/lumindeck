//! The folders the DJ has added and the tracks in them.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

use lumindeck_analysis::{Key, VERSION};
use rusqlite::{OptionalExtension, params};

use crate::{Library, LibraryError, Stamp, Tags, TrackSource, key, now};

/// Tracks stored at a time. Each batch is one write to the disk.
const BATCH: usize = 50;

/// A track in the library.
#[derive(Debug, Clone, PartialEq)]
pub struct Track {
    pub id: i64,
    pub path: String,
    pub tags: Tags,
    /// When it was first seen, in seconds since 1970.
    pub added: i64,
    /// From the analysis, if the file has had one.
    pub bpm: Option<f64>,
    pub key: Option<Key>,
    /// 1 to 5 stars, or 0 without a rating.
    pub stars: u8,
}

/// What a scan did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Scan {
    /// New or changed tracks.
    pub read: usize,
    /// Tracks that are not there any more.
    pub gone: usize,
    /// Of those read, the ones that are known from another place.
    pub moved: usize,
    /// Places that could not be looked into.
    pub unread: usize,
}

impl Library {
    pub fn folders(&self) -> Result<Vec<String>, LibraryError> {
        let connection = self.connection()?;
        let mut query = connection.prepare_cached("SELECT path FROM folders ORDER BY path")?;
        let rows = query.query_map([], |row| row.get(0))?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Adds a folder. It takes the place of any folder inside it, and is refused if it is itself
    /// inside one that is there already.
    pub fn add_folder(&self, folder: &Path) -> Result<(), LibraryError> {
        let path = key(folder)?;
        let known = self.folders()?;
        if let Some(outer) = known.iter().find(|k| folder.starts_with(k)) {
            return Err(LibraryError::Known(outer.into()));
        }
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        for inner in known.iter().filter(|k| Path::new(k).starts_with(folder)) {
            transaction.execute("DELETE FROM folders WHERE path = ?1", [inner])?;
        }
        transaction.execute("INSERT INTO folders (path) VALUES (?1)", [path])?;
        Ok(transaction.commit()?)
    }

    /// Takes a folder and its tracks out of the library. The files stay, and so do their hot cues
    /// and analysis in case the folder comes back.
    pub fn remove_folder(&self, folder: &Path) -> Result<(), LibraryError> {
        let path = key(folder)?;
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        transaction.execute("DELETE FROM folders WHERE path = ?1", [path])?;
        {
            let mut query = transaction.prepare("SELECT id, path FROM tracks")?;
            let mut remove = transaction.prepare("DELETE FROM tracks WHERE id = ?1")?;
            let rows = query.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
            let rows: Vec<(i64, String)> = rows.collect::<Result<_, _>>()?;
            for (id, _) in rows.iter().filter(|r| Path::new(&r.1).starts_with(folder)) {
                remove.execute([id])?;
            }
        }
        Ok(transaction.commit()?)
    }

    /// All tracks that are there, in the order they were added.
    pub fn tracks(&self) -> Result<Vec<Track>, LibraryError> {
        let connection = self.connection()?;
        // An analysis of an earlier version of the file does not count.
        let mut query = connection.prepare_cached(
            "SELECT t.id, t.path, t.title, t.artist, t.album, t.genre, t.seconds, t.added,
                    a.bpm, a.key_tonic, a.key_minor, coalesce(r.stars, 0)
             FROM tracks t LEFT JOIN analysis a INDEXED BY analysis_facts
               ON a.path = t.path AND a.size = t.size AND a.modified_ns = t.modified_ns
               AND a.version = ?1
             LEFT JOIN ratings r ON r.path = t.path
             WHERE NOT t.missing ORDER BY t.id",
        )?;
        let rows = query.query_map([VERSION], |row| {
            Ok(Track {
                id: row.get(0)?,
                path: row.get(1)?,
                tags: Tags {
                    title: row.get(2)?,
                    artist: row.get(3)?,
                    album: row.get(4)?,
                    genre: row.get(5)?,
                    seconds: row.get(6)?,
                },
                added: row.get(7)?,
                bpm: row.get(8)?,
                key: row
                    .get::<_, Option<u8>>(9)?
                    .zip(row.get::<_, Option<bool>>(10)?)
                    .filter(|(tonic, _)| *tonic < 12)
                    .map(|(tonic, minor)| Key { tonic, minor }),
                stars: row.get(11)?,
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// The tracks that are there but have no analysis that counts, the newest first.
    pub fn unanalysed(&self) -> Result<Vec<(PathBuf, Stamp)>, LibraryError> {
        let connection = self.connection()?;
        let mut query = connection.prepare_cached(
            "SELECT t.path, t.size, t.modified_ns FROM tracks t
             WHERE NOT t.missing AND NOT EXISTS (
               SELECT 1 FROM analysis a INDEXED BY analysis_facts
               WHERE a.path = t.path AND a.size = t.size AND a.modified_ns = t.modified_ns
                 AND a.version = ?1)
             ORDER BY t.added DESC, t.id",
        )?;
        let rows = query.query_map([VERSION], |row| {
            let stamp = Stamp {
                size: row.get(1)?,
                modified_ns: row.get(2)?,
            };
            Ok((row.get::<_, String>(0)?.into(), stamp))
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    /// Brings the library up to date with a source: reads what is new or changed, and hides what is
    /// gone. `report` hears how many of the tracks to read are done. Ends early if the folder is
    /// taken out of the library meanwhile.
    pub fn scan(
        &self,
        source: &dyn TrackSource,
        mut report: impl FnMut(usize, usize),
    ) -> Result<Scan, LibraryError> {
        let listing = source.list();
        let known = self.known(source.root())?;
        let mut scan = Scan {
            unread: listing.unread.len(),
            ..Scan::default()
        };
        // A name that is not valid Unicode cannot be stored.
        let there: Vec<(&str, Stamp)> = listing
            .tracks
            .iter()
            .filter_map(|t| Some((t.path.to_str()?, t.stamp)))
            .collect();
        let todo: Vec<_> = there
            .iter()
            .filter(|(path, stamp)| known.get(*path) != Some(&Some(*stamp)))
            .collect();
        let new: Vec<_> = todo
            .iter()
            .filter(|(path, _)| !known.contains_key(*path))
            .map(|(path, stamp)| (*path, *stamp))
            .collect();
        scan.moved = self.recognise(&new)?;
        let known = if scan.moved > 0 {
            self.known(source.root())?
        } else {
            known
        };
        report(0, todo.len());
        for batch in todo.chunks(BATCH) {
            // Read before the library is held, so that nobody waits for the files.
            let read: Vec<_> = batch
                .iter()
                .map(|(path, stamp)| (*path, *stamp, source.tags(Path::new(path))))
                .collect();
            if !self.store(source.root(), &read)? {
                return Ok(scan);
            }
            scan.read += read.len();
            report(scan.read, todo.len());
        }

        let there: HashSet<&str> = there.iter().map(|(path, _)| *path).collect();
        let gone: Vec<&String> = known
            .iter()
            .filter(|(path, stamp)| {
                let hidden = listing
                    .unread
                    .iter()
                    .any(|u| Path::new(path).starts_with(u));
                stamp.is_some() && !there.contains(path.as_str()) && !hidden
            })
            .map(|(path, _)| path)
            .collect();
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        for path in &gone {
            transaction
                .prepare_cached("UPDATE tracks SET missing = 1 WHERE path = ?1")?
                .execute([path])?;
        }
        transaction.commit()?;
        scan.gone = gone.len();
        Ok(scan)
    }

    /// The tracks under `root`, each with its stamp, or `None` if it was gone last time.
    fn known(&self, root: &Path) -> Result<HashMap<String, Option<Stamp>>, LibraryError> {
        let connection = self.connection()?;
        let mut query =
            connection.prepare_cached("SELECT path, size, modified_ns, missing FROM tracks")?;
        let rows = query.query_map([], |row| {
            let stamp = Stamp {
                size: row.get(1)?,
                modified_ns: row.get(2)?,
            };
            let missing: bool = row.get(3)?;
            Ok((row.get::<_, String>(0)?, (!missing).then_some(stamp)))
        })?;
        let mut known = HashMap::new();
        for row in rows {
            let (path, stamp) = row?;
            if Path::new(&path).starts_with(root) {
                known.insert(path, stamp);
            }
        }
        Ok(known)
    }

    /// `false` if the folder has left the library, in which case nothing is stored.
    fn store(&self, root: &Path, read: &[(&str, Stamp, Tags)]) -> Result<bool, LibraryError> {
        let now = now();
        let mut connection = self.connection()?;
        let transaction = connection.transaction()?;
        let folder = transaction
            .query_row(
                "SELECT 1 FROM folders WHERE path = ?1",
                [key(root)?],
                |_| Ok(()),
            )
            .optional()?;
        if folder.is_none() {
            return Ok(false);
        }
        for (path, stamp, tags) in read {
            transaction
                .prepare_cached(
                    "INSERT INTO tracks (path, size, modified_ns, title, artist, album, genre,
                     seconds, added) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
                     ON CONFLICT (path) DO UPDATE SET size = ?2, modified_ns = ?3, title = ?4,
                     artist = ?5, album = ?6, genre = ?7, seconds = ?8, missing = 0",
                )?
                .execute(params![
                    path,
                    stamp.size,
                    stamp.modified_ns,
                    tags.title,
                    tags.artist,
                    tags.album,
                    tags.genre,
                    tags.seconds,
                    now
                ])?;
        }
        transaction.commit()?;
        Ok(true)
    }
}
