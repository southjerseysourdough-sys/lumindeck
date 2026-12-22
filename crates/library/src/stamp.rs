use std::path::Path;
use std::time::UNIX_EPOCH;

/// Tells whether a file is still the one that was analysed: its size and when it last changed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct Stamp {
    pub(crate) size: i64,
    pub(crate) modified_ns: i64,
}

impl Stamp {
    /// `None` if the file or its date cannot be read; such a file is simply not remembered.
    pub fn of(path: &Path) -> Option<Self> {
        let file = std::fs::metadata(path).ok()?;
        let modified = file.modified().ok()?.duration_since(UNIX_EPOCH).ok()?;
        Some(Self {
            size: file.len().try_into().ok()?,
            modified_ns: modified.as_nanos().try_into().ok()?,
        })
    }
}
