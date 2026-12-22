//! What Lumindeck remembers about tracks, in one SQLite file. No Tauri dependency.

mod analysis;
mod covers;
mod crates;
mod cues;
mod moved;
mod plays;
mod ratings;
mod schema;
mod source;
mod stamp;
mod tags;
mod tracks;
mod watch;

use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use rusqlite::Connection;

pub use analysis::Saved;
pub use crates::{Crate, PREPARE};
pub use cues::{HOT_CUES, HotCue};
pub use plays::Play;
pub use ratings::MAX_STARS;
pub use source::{Found, Listing, LocalFolder, TrackSource};
pub use stamp::Stamp;
pub use tags::Tags;
pub use tracks::{Scan, Track};
pub use watch::FolderWatch;

#[derive(Debug, thiserror::Error)]
pub enum LibraryError {
    #[error("{path} could not be opened: {source}")]
    Open {
        path: PathBuf,
        source: rusqlite::Error,
    },
    #[error("the folder {path} could not be made: {source}")]
    Folder {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("{0} was made by a newer version of the app")]
    Newer(PathBuf),
    #[error("the name of {0} cannot be stored")]
    Name(PathBuf),
    #[error("{0} is in the library already")]
    Known(PathBuf),
    #[error("the library could not be used: {0}")]
    Database(#[from] rusqlite::Error),
    #[error("the folders cannot be watched: {0}")]
    Watch(String),
    #[error("the library is unavailable; restart the app")]
    Poisoned,
}

/// The open library. Shared between threads; each call holds it only for one short query.
#[derive(Debug)]
pub struct Library {
    connection: Mutex<Connection>,
}

impl Library {
    /// Opens the file, making or updating it as needed. A file that cannot be read is left alone.
    pub fn open(path: &Path) -> Result<Self, LibraryError> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder).map_err(|source| LibraryError::Folder {
                path: folder.into(),
                source,
            })?;
        }
        let refused = |source| LibraryError::Open {
            path: path.into(),
            source,
        };
        let mut connection = Connection::open(path).map_err(refused)?;
        // A second copy of the app may be writing.
        connection
            .busy_timeout(Duration::from_secs(2))
            .map_err(refused)?;
        // Readers and the writer do not block each other, and a crash cannot damage the file.
        connection
            .pragma_update(None, "journal_mode", "WAL")
            .map_err(refused)?;
        connection
            .pragma_update(None, "synchronous", "NORMAL")
            .map_err(refused)?;
        if !schema::update(&mut connection).map_err(refused)? {
            return Err(LibraryError::Newer(path.into()));
        }
        Ok(Self {
            connection: Mutex::new(connection),
        })
    }

    fn connection(&self) -> Result<MutexGuard<'_, Connection>, LibraryError> {
        self.connection.lock().map_err(|_| LibraryError::Poisoned)
    }
}

/// How a file is named in the tables.
fn key(path: &Path) -> Result<&str, LibraryError> {
    path.to_str().ok_or_else(|| LibraryError::Name(path.into()))
}

/// Seconds since 1970.
fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_secs() as i64)
}
