//! Where tracks come from. The library only knows the trait, so another kind of source (a licensed
//! streaming service, say) can be added next to folders.

use std::ffi::OsStr;
use std::path::{Path, PathBuf};

use walkdir::WalkDir;

use crate::{Stamp, Tags};

/// Files taken from a folder. Not `mp4`: those are nearly always films. One can still be loaded on
/// a deck by hand.
const EXTENSIONS: &[&str] = &[
    "mp3", "wav", "aif", "aiff", "aifc", "flac", "m4a", "aac", "ogg", "oga",
];
/// Folders Windows keeps deleted files and its own data in.
const SKIPPED: &[&str] = &["$RECYCLE.BIN", "System Volume Information"];

/// A track a source has.
#[derive(Debug, Clone)]
pub struct Found {
    pub path: PathBuf,
    pub stamp: Stamp,
}

/// Everything a source has right now.
#[derive(Debug, Default)]
pub struct Listing {
    pub tracks: Vec<Found>,
    /// Places that could not be looked into, so nothing is known about what they hold.
    pub unread: Vec<PathBuf>,
}

pub trait TrackSource {
    /// Every track of this source has a path that starts with this.
    fn root(&self) -> &Path;
    fn list(&self) -> Listing;
    fn tags(&self, path: &Path) -> Tags;
}

/// A folder on this computer with everything below it.
#[derive(Debug)]
pub struct LocalFolder(pub PathBuf);

impl TrackSource for LocalFolder {
    fn root(&self) -> &Path {
        &self.0
    }

    fn list(&self) -> Listing {
        let mut listing = Listing::default();
        let entries = WalkDir::new(&self.0)
            .into_iter()
            .filter_entry(|entry| !is_one_of(Some(entry.file_name()), SKIPPED));
        for entry in entries {
            match entry {
                Ok(entry) => {
                    let path = entry.path();
                    if !entry.file_type().is_file() || !is_track(path) {
                        continue;
                    }
                    match Stamp::of(path) {
                        Some(stamp) => listing.tracks.push(Found {
                            path: path.into(),
                            stamp,
                        }),
                        None => listing.unread.push(path.into()),
                    }
                }
                Err(e) => listing.unread.push(e.path().unwrap_or(&self.0).into()),
            }
        }
        listing
    }

    fn tags(&self, path: &Path) -> Tags {
        Tags::read(path)
    }
}

/// Whether a folder would take this file.
pub(crate) fn is_track(path: &Path) -> bool {
    is_one_of(path.extension(), EXTENSIONS)
}

fn is_one_of(name: Option<&OsStr>, names: &[&str]) -> bool {
    name.is_some_and(|name| names.iter().any(|n| name.eq_ignore_ascii_case(n)))
}
