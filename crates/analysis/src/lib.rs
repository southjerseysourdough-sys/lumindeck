//! What Lumindeck works out about a track from its sound. Pure: samples in, results out, no
//! threads and no files. None of it runs on the audio thread.

mod bars;
mod grid;
pub mod music;
pub mod waveform;

pub use music::{Facts, Key, MonoMix, Tempo};
pub use waveform::{BINS_PER_SECOND, Bin, WaveformBuilder};
