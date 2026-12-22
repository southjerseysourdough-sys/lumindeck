//! Remembers what the analysis of a file found, so it is only done once.

use std::path::Path;

use lumindeck_analysis::{Bin, Facts, Key, Tempo, VERSION};
use rusqlite::{OptionalExtension, Row, params};

use crate::{Library, LibraryError, Stamp};

/// A finished analysis.
#[derive(Debug, Clone, PartialEq)]
pub struct Saved {
    pub bins: Vec<Bin>,
    pub facts: Facts,
}

impl Library {
    /// The analysis of a file, unless the file or the way it is analysed has changed since.
    pub fn analysis(&self, path: &Path, stamp: Stamp) -> Result<Option<Saved>, LibraryError> {
        let Some(path) = path.to_str() else {
            return Ok(None);
        };
        let connection = self.connection()?;
        let mut query = connection.prepare_cached(
            "SELECT waveform, bpm, beats, first_bar, key_tonic, key_minor, loudness FROM analysis
             WHERE path = ?1 AND size = ?2 AND modified_ns = ?3 AND version = ?4",
        )?;
        Ok(query
            .query_row(params![path, stamp.size, stamp.modified_ns, VERSION], read)
            .optional()?
            .flatten())
    }

    /// Remembers an analysis in place of any earlier one of the same file.
    pub fn save_analysis(
        &self,
        path: &Path,
        stamp: Stamp,
        bins: &[Bin],
        facts: &Facts,
    ) -> Result<(), LibraryError> {
        // A name that is not valid Unicode cannot be a key. Such a file is analysed every time.
        let Some(path) = path.to_str() else {
            return Ok(());
        };
        let tempo = facts.tempo.as_ref();
        let beats: Option<Vec<u8>> =
            tempo.map(|tempo| tempo.beats.iter().flat_map(|t| t.to_le_bytes()).collect());
        self.connection()?
            .prepare_cached(
                "INSERT OR REPLACE INTO analysis (path, size, modified_ns, version, waveform, bpm,
                 beats, first_bar, key_tonic, key_minor, loudness)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            )?
            .execute(params![
                path,
                stamp.size,
                stamp.modified_ns,
                VERSION,
                bins.as_flattened(),
                tempo.map(|tempo| tempo.bpm),
                beats,
                tempo.map(|tempo| tempo.first_bar as i64),
                facts.key.map(|key| key.tonic),
                facts.key.map(|key| key.minor),
                facts.loudness,
            ])?;
        Ok(())
    }
}

/// `None` for a row that makes no sense, which is then analysed afresh.
fn read(row: &Row<'_>) -> rusqlite::Result<Option<Saved>> {
    let waveform = row.get_ref(0)?.as_blob()?;
    let (bins, rest) = waveform.as_chunks::<3>();
    if !rest.is_empty() {
        return Ok(None);
    }
    let first_bar: Option<i64> = row.get(3)?;
    let tempo = match (row.get(1)?, row.get_ref(2)?.as_blob_or_null()?, first_bar) {
        (Some(bpm), Some(beats), Some(first_bar)) => {
            let (beats, rest) = beats.as_chunks::<8>();
            let first_bar = usize::try_from(first_bar).unwrap_or(usize::MAX);
            if !rest.is_empty() || first_bar >= beats.len() {
                return Ok(None);
            }
            Some(Tempo {
                bpm,
                beats: beats.iter().map(|b| f64::from_le_bytes(*b)).collect(),
                first_bar,
            })
        }
        _ => None,
    };
    let key = row
        .get::<_, Option<u8>>(4)?
        .zip(row.get::<_, Option<bool>>(5)?)
        .filter(|(tonic, _)| *tonic < 12)
        .map(|(tonic, minor)| Key { tonic, minor });
    Ok(Some(Saved {
        bins: bins.to_vec(),
        facts: Facts {
            tempo,
            key,
            loudness: row.get(6)?,
        },
    }))
}
