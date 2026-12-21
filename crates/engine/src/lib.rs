//! Lumindeck's real-time audio engine.
//!
//! - [`track`]: decoded audio storage readable from the audio thread without locks.
//! - [`decode`]: file decoding and resampling on worker threads.
//! - [`renderer`]: the audio-thread renderer and its command protocol.
//! - [`state`]: lock-free state the audio thread publishes.
//! - [`output`]: cpal device output and the [`Engine`] handle.

pub mod decode;
pub mod mixer;
pub mod output;
pub mod platter;
pub mod renderer;
pub mod state;
pub mod track;

pub use decode::{DecodeError, LoadedTrack, TrackInfo, decode_file, load_track};
pub use mixer::{MixerControl, MixerSnapshot};
pub use output::{Engine, EngineError, OutputConfig, OutputInfo};
pub use renderer::{EngineCommand, MAX_DECKS};
pub use state::{DeckSnapshot, EngineStats};
pub use track::TrackBuffer;
