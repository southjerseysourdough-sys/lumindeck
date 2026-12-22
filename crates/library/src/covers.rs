//! The picture in a file, small enough for a list.

use std::io::Cursor;
use std::path::Path;

use image::codecs::jpeg::JpegEncoder;
use image::{ImageReader, Limits};
use rusqlite::{OptionalExtension, params};

use crate::{Library, LibraryError, Stamp, key, tags};

/// Longest side in pixels: sharp on a deck, also on a screen at 200 percent.
const SIZE: u32 = 112;
const QUALITY: u8 = 82;
/// No cover is larger. A file that says so would only take the memory away.
const LARGEST: u32 = 10_000;

impl Library {
    /// The cover of a track as a small JPEG. `None` if it has none that can be shown.
    ///
    /// It is read from the file once and kept until the file changes.
    pub fn cover(&self, path: &Path) -> Result<Option<Vec<u8>>, LibraryError> {
        let name = key(path)?;
        let Some(stamp) = Stamp::of(path) else {
            return Ok(None);
        };
        let kept: Option<Option<Vec<u8>>> = self
            .connection()?
            .prepare_cached(
                "SELECT jpeg FROM covers WHERE path = ?1 AND size = ?2 AND modified_ns = ?3",
            )?
            .query_row(params![name, stamp.size, stamp.modified_ns], |row| {
                row.get(0)
            })
            .optional()?;
        if let Some(kept) = kept {
            return Ok(kept);
        }
        // A file that cannot be read now, because something else has it open, may be fine later.
        let Some(picture) = tags::picture(path) else {
            return Ok(None);
        };
        // A damaged picture is the same as none.
        let jpeg = picture
            .and_then(|picture| std::panic::catch_unwind(|| shrink(&picture)).ok())
            .flatten();
        self.connection()?
            .prepare_cached(
                "INSERT OR REPLACE INTO covers (path, size, modified_ns, jpeg)
                 VALUES (?1, ?2, ?3, ?4)",
            )?
            .execute(params![name, stamp.size, stamp.modified_ns, jpeg])?;
        Ok(jpeg)
    }
}

fn shrink(picture: &[u8]) -> Option<Vec<u8>> {
    let mut reader = ImageReader::new(Cursor::new(picture))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(LARGEST);
    limits.max_image_height = Some(LARGEST);
    reader.limits(limits);
    let small = reader.decode().ok()?.thumbnail(SIZE, SIZE).into_rgb8();
    let mut jpeg = Vec::new();
    small
        .write_with_encoder(JpegEncoder::new_with_quality(&mut jpeg, QUALITY))
        .ok()?;
    Some(jpeg)
}
