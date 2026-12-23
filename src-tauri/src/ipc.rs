//! Types that cross the IPC boundary. Their JSON shape is pinned by `src/lib/ipc-contract.json`,
//! which the TypeScript side type-checks against `src/lib/engine/types.ts`.

use std::path::Path;

use lumindeck_analysis::{Facts, Key};
use lumindeck_engine::{
    DeckSnapshot, EngineStats, MixerSnapshot, OutputConfig, OutputInfo, Recorded,
    RecordingSnapshot, TrackInfo,
};
use lumindeck_library::{Crate, HotCue, Play, Scan, Track};
use lumindeck_midi::{Device, Kind, Message};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppInfo {
    /// Product name from `tauri.conf.json`: the single source of the app name.
    pub name: String,
    pub version: String,
    pub output: OutputState,
    pub deck_count: usize,
    /// Why nothing is remembered about tracks, if the library could not be opened.
    pub library_error: Option<String>,
    /// Whether this build can update itself.
    pub updates: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputState {
    /// The settings in use.
    pub config: OutputConfig,
    /// The open stream; `None` when audio is not running.
    pub info: Option<OutputInfo>,
    /// Why audio is not running.
    pub error: Option<String>,
    /// Something to tell the user although audio is running.
    pub notice: Option<String>,
}

/// A MIDI controller that is connected.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiDeviceDto {
    pub name: String,
    /// Why nothing comes from it.
    pub error: Option<String>,
}

impl From<Device> for MidiDeviceDto {
    fn from(device: Device) -> Self {
        Self {
            name: device.name,
            error: device.error,
        }
    }
}

/// What one knob, fader or button of a controller did.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MidiMessageDto {
    pub device: String,
    /// 1 to 16.
    pub channel: u8,
    /// `note`, `control` or `bend`.
    pub kind: &'static str,
    pub number: u8,
    /// Up to 127, or up to 16,383 for `bend`.
    pub value: u16,
}

impl From<Message> for MidiMessageDto {
    fn from(message: Message) -> Self {
        Self {
            device: message.device.as_ref().to_owned(),
            channel: message.channel,
            kind: match message.kind {
                Kind::Note => "note",
                Kind::Control => "control",
                Kind::Bend => "bend",
            },
            number: message.number,
            value: message.value,
        }
    }
}

/// The result of changing the output settings.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OutputChange {
    pub output: OutputState,
    /// Every loaded track: ids change when tracks had to be decoded for a new sample rate.
    pub tracks: Vec<LoadedTrackDto>,
    /// Why the requested output was refused, if the previous one is back in use.
    pub refusal: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedTrackDto {
    pub deck: usize,
    pub track_id: u64,
    pub info: TrackInfo,
    /// Engine sample rate the track was decoded to.
    pub sample_rate: u32,
}

/// What the analysis found out. `null` where a track has no clear answer.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackFactsDto {
    pub tempo: Option<TempoDto>,
    pub key: Option<KeyDto>,
    /// Loudness of the whole track in LUFS.
    pub loudness: Option<f64>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TempoDto {
    pub bpm: f64,
    /// Time of every beat in seconds.
    pub beats: Vec<f64>,
    /// Index of the first beat that starts a bar; every fourth one after it does too.
    pub first_bar: usize,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyDto {
    /// 0 is C, 11 is B.
    pub tonic: u8,
    pub minor: bool,
}

impl From<Key> for KeyDto {
    fn from(Key { tonic, minor }: Key) -> Self {
        Self { tonic, minor }
    }
}

impl From<&Facts> for TrackFactsDto {
    fn from(facts: &Facts) -> Self {
        Self {
            tempo: facts.tempo.as_ref().map(|tempo| TempoDto {
                bpm: tempo.bpm,
                beats: tempo.beats.clone(),
                first_bar: tempo.first_bar,
            }),
            key: facts.key.map(Into::into),
            loudness: facts.loudness,
        }
    }
}

/// The DJ's folders and every track in them.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryDto {
    pub folders: Vec<FolderDto>,
    pub tracks: Vec<LibraryTrackDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FolderDto {
    pub path: String,
    /// `false` if it is not there now, as when its drive is unplugged.
    pub found: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LibraryTrackDto {
    pub id: i64,
    pub path: String,
    pub title: String,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub genre: Option<String>,
    pub seconds: Option<f64>,
    /// Seconds since 1970.
    pub added: i64,
    /// Both are `null` until the track has been analysed.
    pub bpm: Option<f64>,
    pub key: Option<KeyDto>,
    /// The analysis could not read the file.
    pub unreadable: bool,
    /// 1 to 5, or 0 without a rating.
    pub stars: u8,
}

/// A list of tracks. Number 0 holds the ones to play next and has no name.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CrateDto {
    pub id: i64,
    pub name: String,
    pub paths: Vec<String>,
}

impl From<Crate> for CrateDto {
    fn from(Crate { id, name, paths }: Crate) -> Self {
        Self { id, name, paths }
    }
}

/// A track that was played.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PlayDto {
    pub id: i64,
    pub path: String,
    /// As they were then.
    pub title: String,
    pub artist: Option<String>,
    /// Seconds since 1970.
    pub at: i64,
}

impl From<Play> for PlayDto {
    fn from(play: Play) -> Self {
        let Play {
            id,
            path,
            title,
            artist,
            at,
        } = play;
        Self {
            id,
            path,
            title,
            artist,
            at,
        }
    }
}

/// How far the analysis of the library is.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysisDto {
    /// Out of `total`. Both are 0 when there is nothing to do.
    pub done: usize,
    pub total: usize,
    pub paused: bool,
    /// The track that was just finished.
    pub track: Option<AnalysedDto>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AnalysedDto {
    pub path: String,
    pub bpm: Option<f64>,
    pub key: Option<KeyDto>,
    pub unreadable: bool,
}

impl AnalysedDto {
    /// `facts` is `None` if the file could not be read.
    pub fn new(path: &Path, facts: Option<&Facts>) -> Self {
        Self {
            path: path.to_string_lossy().into_owned(),
            bpm: facts.and_then(|f| f.tempo.as_ref()).map(|t| t.bpm),
            key: facts.and_then(|f| f.key).map(Into::into),
            unreadable: facts.is_none(),
        }
    }
}

impl From<Track> for LibraryTrackDto {
    fn from(track: Track) -> Self {
        let Track {
            id,
            path,
            tags,
            added,
            bpm,
            key,
            stars,
        } = track;
        Self {
            id,
            path,
            title: tags.title,
            artist: tags.artist,
            album: tags.album,
            genre: tags.genre,
            seconds: tags.seconds,
            added,
            bpm,
            key: key.map(Into::into),
            unreadable: false,
            stars,
        }
    }
}

/// How many of the new and changed tracks have been read.
#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanProgress {
    pub done: usize,
    pub total: usize,
}

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ScanDto {
    /// New or changed tracks.
    pub read: usize,
    /// Tracks that are not there any more.
    pub gone: usize,
    /// Known tracks that are in another place now, so crates and history have changed.
    pub moved: usize,
    /// Places that could not be looked into.
    pub unread: usize,
}

impl From<Scan> for ScanDto {
    fn from(scan: Scan) -> Self {
        let Scan {
            read,
            gone,
            moved,
            unread,
        } = scan;
        Self {
            read,
            gone,
            moved,
            unread,
        }
    }
}

/// Sent about 60 times a second on the engine channel.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineEvent {
    /// Engine clock (ns since start) when this event was sent; the UI uses it to map engine
    /// timestamps onto `performance.now()`.
    pub sent_at_ns: u64,
    pub decks: Vec<DeckSnapshot>,
    pub mixer: MixerSnapshot,
    /// Included about four times a second.
    pub stats: Option<EngineStats>,
    /// `None` while nothing is recorded.
    pub recording: Option<RecordingSnapshot>,
}

/// Sent once a recording has ended, whether it was stopped or could not go on.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordedDto {
    /// The file, or the first of several if it got too long for one.
    pub path: String,
    pub files: usize,
    #[serde(flatten)]
    pub length: RecordingSnapshot,
    /// Why it ended by itself.
    pub error: Option<String>,
}

impl From<Recorded> for RecordedDto {
    fn from(recorded: Recorded) -> Self {
        Self {
            path: recorded.path.to_string_lossy().into(),
            files: recorded.files,
            length: recorded.length,
            error: recorded.error.map(|e| e.to_string()),
        }
    }
}

/// A hot cue in seconds; one with an end is a saved loop.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct HotCueDto {
    pub seconds: f64,
    pub end: Option<f64>,
}

impl HotCueDto {
    pub fn checked(self) -> Result<HotCue, String> {
        let Self { seconds, end } = self;
        let ends = end.is_none_or(|end| end.is_finite() && end > seconds);
        if seconds.is_finite() && seconds >= 0.0 && ends {
            Ok(HotCue { seconds, end })
        } else {
            Err("Invalid hot cue".into())
        }
    }
}

impl From<HotCue> for HotCueDto {
    fn from(HotCue { seconds, end }: HotCue) -> Self {
        Self { seconds, end }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumindeck_engine::mixer::{Band, Curve, PhonesOutput, Side};
    use lumindeck_engine::{ExclusiveSupport, FxKind, MixerControl, OutputDevice, OutputMode};
    use std::path::PathBuf;

    fn contract_path() -> PathBuf {
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../src/lib/ipc-contract.json")
    }

    fn sample() -> serde_json::Value {
        let facts = TrackFactsDto {
            tempo: Some(TempoDto {
                bpm: 126.5,
                beats: vec![0.25, 0.75],
                first_bar: 1,
            }),
            key: Some(KeyDto {
                tonic: 9,
                minor: true,
            }),
            loudness: Some(-9.5),
        };
        let deck = DeckSnapshot {
            track_id: 3,
            playing: true,
            position: 4800.5,
            rate: 1.0,
            frames_ready: 96_000,
            frames_total: 480_000,
            loading: true,
            engine_time_ns: 1_000_000,
            sample_rate: 48_000,
            pitch: 1.0,
            key_lock: false,
            key_shift: 0,
            cue: 2400.0,
            previewing: false,
            loop_start: 24_000.0,
            loop_end: 48_000.0,
            looping: true,
            lapped: false,
            reverse: false,
            sync: true,
            following: false,
            leading: true,
        };
        let stats = EngineStats {
            callbacks: 10,
            overruns: 0,
            late_callbacks: 0,
            worst_gap_ms: 10.4,
            backend_xruns: 0,
            peak_load: 0.25,
            average_load: 0.125,
            buffer_frames: 256,
            requested_buffer_frames: 256,
            output_latency_ms: 10.5,
            sample_rate: 48_000,
            channels: 2,
            stream_errors: 0,
            stream_lost: false,
        };
        let output = OutputInfo {
            host: "WASAPI".into(),
            device: "Speakers".into(),
            mode: OutputMode::Exclusive,
            sample_rate: 48_000,
            channels: 2,
            sample_format: "f32".into(),
            requested_buffer_frames: Some(240),
        };
        let info = TrackInfo {
            path: PathBuf::from("music/track.flac"),
            title: "track".into(),
            artist: Some("artist".into()),
            source_sample_rate: 44_100,
            source_channels: 2,
            duration_seconds: Some(240.0),
        };
        let output = OutputState {
            config: OutputConfig {
                device: Some("{0.0.0.00000000}.{1}".into()),
                mode: OutputMode::Exclusive,
                buffer_ms: 5,
            },
            info: Some(output),
            error: None,
            notice: None,
        };
        let track = LoadedTrackDto {
            deck: 0,
            track_id: 3,
            info,
            sample_rate: 48_000,
        };
        let length = RecordingSnapshot {
            seconds: 61.5,
            missed: 0.0,
        };
        serde_json::json!({
            "appInfo": AppInfo {
                name: "Lumindeck".into(),
                version: "0.1.0".into(),
                output: output.clone(),
                deck_count: 2,
                library_error: None,
                updates: false,
            },
            "trackFacts": facts,
            "midiDevices": [MidiDeviceDto {
                name: "Pad".into(),
                error: Some("busy".into()),
            }],
            "midi": [MidiMessageDto {
                device: "Pad".into(),
                channel: 1,
                kind: "control",
                number: 7,
                value: 127,
            }],
            "library": LibraryDto {
                folders: vec![FolderDto { path: "C:/music".into(), found: true }],
                tracks: vec![LibraryTrackDto {
                    id: 1,
                    path: "C:/music/track.flac".into(),
                    title: "track".into(),
                    artist: Some("artist".into()),
                    album: Some("album".into()),
                    genre: Some("House".into()),
                    seconds: Some(240.5),
                    added: 1_700_000_000,
                    bpm: Some(124.0),
                    key: Some(KeyDto { tonic: 9, minor: true }),
                    unreadable: false,
                    stars: 4,
                }],
            },
            "analysis": AnalysisDto {
                done: 3,
                total: 20,
                paused: false,
                track: Some(AnalysedDto {
                    path: "C:/music/track.flac".into(),
                    bpm: Some(124.0),
                    key: Some(KeyDto { tonic: 9, minor: true }),
                    unreadable: false,
                }),
            },
            "crate": CrateDto { id: 2, name: "Friday".into(), paths: vec!["C:/music/track.flac".into()] },
            "play": PlayDto {
                id: 7,
                path: "C:/music/track.flac".into(),
                title: "track".into(),
                artist: Some("artist".into()),
                at: 1_700_000_000,
            },
            "scanProgress": ScanProgress { done: 50, total: 120 },
            "scan": ScanDto { read: 120, gone: 1, moved: 2, unread: 0 },
            "hotCue": HotCueDto { seconds: 1.5, end: Some(3.5) },
            "loadedTrack": track.clone(),
            "outputDevices": [OutputDevice {
                id: "{0.0.0.00000000}.{1}".into(),
                name: "Speakers".into(),
                is_default: true,
                exclusive: Some(ExclusiveSupport { sample_rate: 48_000, min_buffer_ms: 3 }),
            }],
            "outputChange": OutputChange { output, tracks: vec![track], refusal: None },
            "engineEvent": EngineEvent {
                sent_at_ns: 2_000_000,
                decks: vec![deck],
                mixer: MixerSnapshot::default(),
                stats: Some(stats),
                recording: Some(length),
            },
            "recorded": RecordedDto {
                path: "C:/music/mix.wav".into(),
                files: 1,
                length,
                error: Some("The disk is full".into()),
            },
            "mixerControls": [
                MixerControl::Crossfader { position: -0.5 },
                MixerControl::Curve { curve: Curve::Cut },
                MixerControl::Trim { deck: 0, db: -3.0 },
                MixerControl::Fader { deck: 1, level: 0.5 },
                MixerControl::Assignment { deck: 1, side: Side::Thru },
                MixerControl::Eq { deck: 0, band: Band::Low, db: -12.0 },
                MixerControl::Kill { deck: 1, band: Band::High, on: true },
                MixerControl::Filter { deck: 0, position: -0.25 },
                MixerControl::Master { db: -6.0 },
                MixerControl::Cue { deck: 1, on: true },
                MixerControl::PhonesOutput { output: PhonesOutput::Outputs34 },
                MixerControl::PhonesMix { mix: 0.25 },
                MixerControl::PhonesLevel { db: -18.0 },
                MixerControl::FxKind { unit: 1, kind: FxKind::Crush },
                MixerControl::FxOn { unit: 0, on: true },
                MixerControl::FxBeats { unit: 0, beats: 0.75 },
                MixerControl::FxAmount { unit: 1, amount: 0.25 },
                MixerControl::FxDeck { unit: 0, deck: 1, on: true },
            ],
        })
    }

    /// Fails if a Rust IPC type changes shape without the contract (and therefore the TS types)
    /// being updated. Regenerate with `UPDATE_IPC_CONTRACT=1 cargo test -p lumindeck`.
    #[test]
    fn ipc_types_match_the_contract() {
        let actual = serde_json::to_string_pretty(&sample()).unwrap() + "\n";
        let path = contract_path();
        if std::env::var_os("UPDATE_IPC_CONTRACT").is_some() {
            std::fs::write(&path, &actual).unwrap();
            return;
        }
        let expected = std::fs::read_to_string(&path)
            .unwrap_or_default()
            .replace("\r\n", "\n");
        assert_eq!(
            expected, actual,
            "IPC contract changed: update src/lib/engine/types.ts, then run with UPDATE_IPC_CONTRACT=1"
        );
    }
}
