//! What Lumindeck works out about a track from its sound. Pure: samples in, results out, no
//! threads and no files. None of it runs on the audio thread.

mod bars;
mod grid;
mod loudness;
pub mod music;
pub mod waveform;

/// Raise this whenever the same file would give a different result, so that saved ones are redone.
pub const VERSION: u32 = 2;

pub use music::{Facts, Key, Listener, Tempo};
pub use waveform::{BINS_PER_SECOND, Bin, WaveformBuilder};
