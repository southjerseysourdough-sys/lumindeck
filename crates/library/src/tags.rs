//! What a file says about itself.

use std::borrow::Cow;
use std::path::Path;

use lofty::config::ParseOptions;
use lofty::file::TaggedFile;
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::Tag;

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Tags {
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    /// Length in seconds, if the file states it.
    pub seconds: Option<f64>,
}

impl Tags {
    /// Reads the tags of a file. One that has none, or that cannot be read, goes by its name.
    pub fn read(path: &Path) -> Self {
        // A damaged file must not end the scan of a whole folder.
        let mut tags = std::panic::catch_unwind(|| from_file(path))
            .ok()
            .flatten()
            .unwrap_or_default();
        if tags.title.is_empty() {
            let name = path.file_stem().unwrap_or_default().to_string_lossy();
            // Shops and rips name files like this.
            match name.split_once(" - ") {
                Some((artist, title)) if tags.artist.is_none() => {
                    tags.artist = tidy(artist.into());
                    tags.title = tidy(title.into()).unwrap_or_default();
                }
                _ => tags.title = name.trim().into(),
            }
        }
        tags
    }
}

/// The cover in a file, as it is in there. The inner `None` means that it has none, the outer that the
/// file cannot be read.
pub(crate) fn picture(path: &Path) -> Option<Option<Vec<u8>>> {
    std::panic::catch_unwind(|| {
        let options = ParseOptions::new().read_properties(false);
        let file = probe(path, options)?;
        let pictures = || file.tags().iter().flat_map(Tag::pictures);
        let front = pictures().find(|p| p.pic_type() == PictureType::CoverFront);
        Some(front.or_else(|| pictures().next()).map(|p| p.data().into()))
    })
    .ok()
    .flatten()
}

fn probe(path: &Path, options: ParseOptions) -> Option<TaggedFile> {
    // The type is told by the content: files with a wrong extension are common.
    Probe::open(path)
        .ok()?
        .options(options)
        .guess_file_type()
        .ok()?
        .read()
        .ok()
}

fn from_file(path: &Path) -> Option<Tags> {
    // Pictures are large and not needed here.
    let file = probe(path, ParseOptions::new().read_cover_art(false))?;
    // A file can have several kinds of tag, each filled in differently. The usual kind goes first.
    let kinds = || file.primary_tag().into_iter().chain(file.tags());
    let first = |get: fn(&Tag) -> Option<Cow<'_, str>>| kinds().find_map(|t| get(t).and_then(tidy));
    let seconds = file.properties().duration().as_secs_f64();
    Some(Tags {
        title: first(|t| t.title()).unwrap_or_default(),
        artist: first(|t| t.artist()),
        album: first(|t| t.album()),
        genre: first(|t| t.genre()),
        seconds: (seconds > 0.0).then_some(seconds),
    })
}

/// Without padding; `None` if nothing is left.
fn tidy(text: Cow<'_, str>) -> Option<String> {
    let text = text.trim_matches(|c: char| c.is_whitespace() || c == '\0');
    (!text.is_empty()).then(|| text.into())
}
