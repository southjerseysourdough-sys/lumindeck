//! Lumindeck's real-time audio engine.
//!
//! - [`track`]: decoded audio storage readable from the audio thread without locks.
//! - [`decode`]: file decoding and resampling on worker threads.
//! - [`renderer`]: the audio-thread renderer and its command protocol.
//! - [`state`]: lock-free state the audio thread publishes.
//! - [`recording`]: writes the master output to a file.
//! - [`output`]: device output (shared or exclusive) and the [`Engine`] handle.

pub mod decode;
mod flac;
mod keylock;
mod looping;
pub mod mixer;
mod mp4;
pub mod output;
pub mod platter;
pub mod recording;
pub mod renderer;
pub mod state;
mod stroke;
mod stylus;
mod sync;
pub mod track;

pub use decode::{DecodeError, LoadedTrack, TrackInfo, decode_file, hear_track, load_track};
pub use lumindeck_dsp::fx::FxKind;
pub use mixer::{FX_UNITS, MixerControl, MixerSnapshot};
pub use output::{
    Engine, EngineError, ExclusiveSupport, OutputConfig, OutputDevice, OutputInfo, OutputMode,
    output_devices,
};
pub use recording::{RecordError, Recorded, Recorder, RecordingFormat, RecordingSnapshot};
pub use renderer::{EngineCommand, MAX_DECKS};
pub use state::{DeckSnapshot, EngineStats};
pub use track::TrackBuffer;
