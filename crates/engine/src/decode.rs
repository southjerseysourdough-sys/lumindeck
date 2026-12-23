//! File decoding on a worker thread: probe, decode, mix to stereo, resample to the engine rate,
//! and stream the result into a [`TrackBuffer`] so playback can start before decoding finishes.

use std::fs::File;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::thread::JoinHandle;

use rubato::audioadapter_buffers::direct::InterleavedSlice;
use rubato::{Fft, FixedSync, Indexing, Resampler};
use serde::Serialize;
use symphonia::core::codecs::audio::well_known::{CODEC_ID_AAC, CODEC_ID_OPUS};
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::probe::Hint;
use symphonia::core::formats::{FormatOptions, FormatReader, TrackType};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;

use crate::mp4::{Span, audio_span};
use crate::track::{MAX_TRACK_SECONDS, STORED_CHANNELS, TrackBuffer, TrackWriter};

/// Frames fed to the resampler per call.
const RESAMPLE_CHUNK: usize = 1024;
/// Files with a lower rate than this are brought up to [`HEARD_RATE`] by [`hear_track`].
const LOWEST_HEARD_RATE: u32 = 44_100;
const HEARD_RATE: u32 = 48_000;
/// No real file is outside of this. A damaged one can state any rate, and resampling from a few
/// samples per second would make hours out of seconds.
const REAL_RATES: std::ops::RangeInclusive<u32> = 4_000..=768_000;

#[derive(Debug, thiserror::Error)]
pub enum DecodeError {
    #[error("could not open {path}: {source}")]
    Open {
        path: PathBuf,
        source: std::io::Error,
    },
    #[error("unsupported or unrecognised audio format")]
    UnsupportedFormat,
    #[error("the file has no audio track")]
    NoAudioTrack,
    #[error("the audio track does not state its sample rate")]
    UnknownSampleRate,
    #[error("the file is damaged: it says it has {0} samples per second")]
    OddSampleRate(u32),
    #[error("the audio track has no channels")]
    NoChannels,
    #[error("{0}")]
    UnsupportedCodec(&'static str),
    #[error("could not set up resampling from {from} Hz to {to} Hz: {reason}")]
    Resampler { from: u32, to: u32, reason: String },
    #[error("could not start the decode thread: {0}")]
    Thread(std::io::Error),
}

/// What is known about a file right after probing.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackInfo {
    pub path: PathBuf,
    /// File name without extension. The app puts the one from the tags in its place.
    pub title: String,
    /// Only the tags know, and the engine does not read them.
    pub artist: Option<String>,
    pub source_sample_rate: u32,
    pub source_channels: usize,
    /// Duration in seconds if the container states it.
    pub duration_seconds: Option<f64>,
}

/// A track whose decoding has started.
#[derive(Debug)]
pub struct LoadedTrack {
    pub info: TrackInfo,
    pub buffer: Arc<TrackBuffer>,
    pub worker: JoinHandle<()>,
}

struct Probed {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track_id: u32,
    info: TrackInfo,
    /// Real length in source frames, if known.
    frames: Option<u64>,
    /// What to keep of the decoded sound, without the encoder's padding.
    span: Span,
}

fn probe(path: &Path) -> Result<Probed, DecodeError> {
    let file = File::open(path).map_err(|source| DecodeError::Open {
        path: path.to_path_buf(),
        source,
    })?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let format = symphonia::default::get_probe()
        .probe(
            &hint,
            mss,
            FormatOptions::default(),
            MetadataOptions::default(),
        )
        .map_err(|_| DecodeError::UnsupportedFormat)?;

    let track = format
        .default_track(TrackType::Audio)
        .ok_or(DecodeError::NoAudioTrack)?;
    let params = track
        .codec_params
        .as_ref()
        .and_then(|p| p.audio())
        .ok_or(DecodeError::NoAudioTrack)?;
    let sample_rate = params.sample_rate.ok_or(DecodeError::UnknownSampleRate)?;
    if !REAL_RATES.contains(&sample_rate) {
        return Err(DecodeError::OddSampleRate(sample_rate));
    }
    let channels = params.channels.as_ref().map_or(0, |c| c.count());
    if channels == 0 {
        return Err(DecodeError::NoChannels);
    }
    let decoder = symphonia::default::get_codecs()
        .make_audio_decoder(params, &AudioDecoderOptions::default())
        .map_err(|_| {
            DecodeError::UnsupportedCodec(match params.codec {
                CODEC_ID_OPUS => "Opus audio is not supported",
                CODEC_ID_AAC => "this kind of AAC (surround or HE-AAC) is not supported",
                _ => "this kind of audio is not supported",
            })
        })?;
    let track_id = track.id;
    // Symphonia trims the other formats itself.
    let span = File::open(path)
        .ok()
        .and_then(|mut file| audio_span(&mut file, sample_rate))
        .unwrap_or(Span {
            start: 0,
            end: None,
        });
    let frames = track
        .num_frames
        .map(|total| span.end.map_or(total, |end| total.min(end)))
        .map(|end| end.saturating_sub(span.start));

    let title = path
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let info = TrackInfo {
        path: path.to_path_buf(),
        title,
        artist: None,
        source_sample_rate: sample_rate,
        source_channels: channels,
        duration_seconds: frames.map(|f| f as f64 / f64::from(sample_rate)),
    };
    Ok(Probed {
        format,
        decoder,
        track_id,
        info,
        frames,
        span: Span {
            start: span.start,
            // The packet table can be more exact than the edit list.
            end: span.end.and(frames).map(|f| span.start + f).or(span.end),
        },
    })
}

/// Probes `path` on the calling thread, then decodes it on a new worker thread into a buffer at
/// `engine_rate`. Returns as soon as the file is known to be decodable.
pub fn load_track(path: &Path, engine_rate: u32) -> Result<LoadedTrack, DecodeError> {
    let probed = probe(path)?;
    let source_rate = probed.info.source_sample_rate;
    let estimate = probed.frames.map_or(0, |f| {
        (f as f64 * f64::from(engine_rate) / f64::from(source_rate)).ceil() as usize
    });
    let buffer = Arc::new(TrackBuffer::new(engine_rate, estimate));
    let mut resampler = resampler(source_rate, engine_rate)?;
    let info = probed.info.clone();
    let writer = TrackWriter::new(buffer.clone());
    let worker = std::thread::Builder::new()
        .name("lumindeck-decode".into())
        .spawn(move || {
            let (writer, failed) = decode(probed, writer, engine_rate, resampler.as_mut());
            if failed && !writer.buffer().is_cancelled() {
                writer.fail();
            } else {
                writer.finish();
            }
        })
        .map_err(DecodeError::Thread)?;
    Ok(LoadedTrack {
        info,
        buffer,
        worker,
    })
}

/// `None` if the rates are the same.
fn resampler(from: u32, to: u32) -> Result<Option<Fft<f32>>, DecodeError> {
    if from == to {
        return Ok(None);
    }
    Fft::<f32>::new(
        from as usize,
        to as usize,
        RESAMPLE_CHUNK,
        STORED_CHANNELS,
        FixedSync::Input,
    )
    .map(Some)
    .map_err(|e| DecodeError::Resampler {
        from,
        to,
        reason: e.to_string(),
    })
}

/// Decodes a file on the calling thread and passes it on piece by piece without keeping it, for
/// looking at a track that is not going to be played. `begin` is told the sample rate and returns
/// what takes the interleaved stereo. `false` if the file broke off or holds no sound.
pub fn hear_track<H: FnMut(&[f32])>(
    path: &Path,
    begin: impl FnOnce(u32) -> H,
) -> Result<bool, DecodeError> {
    let probed = probe(path)?;
    let source_rate = probed.info.source_sample_rate;
    let rate = if source_rate < LOWEST_HEARD_RATE {
        HEARD_RATE
    } else {
        source_rate
    };
    let mut resampler = resampler(source_rate, rate)?;
    let ear = Ear {
        hear: begin(rate),
        frames: 0,
        most: MAX_TRACK_SECONDS * rate as usize,
    };
    let (ear, failed) = decode(probed, ear, rate, resampler.as_mut());
    Ok(!failed && ear.frames > 0)
}

/// Decodes a whole file synchronously. Used by tests and offline tools.
pub fn decode_file(path: &Path, engine_rate: u32) -> Result<Arc<TrackBuffer>, DecodeError> {
    let loaded = load_track(path, engine_rate)?;
    // A panicking worker leaves the buffer marked incomplete; callers check `is_complete`.
    let _ = loaded.worker.join();
    Ok(loaded.buffer)
}

/// Where decoded sound goes.
trait Sink {
    /// Takes interleaved stereo. `false` once there is no room for more.
    fn push(&mut self, stereo: &[f32]) -> bool;
    /// Frames taken so far.
    fn frames(&self) -> usize;
    fn is_cancelled(&self) -> bool;
}

impl Sink for TrackWriter {
    fn push(&mut self, stereo: &[f32]) -> bool {
        self.push_interleaved(stereo)
    }

    fn frames(&self) -> usize {
        self.frames_written()
    }

    fn is_cancelled(&self) -> bool {
        self.buffer().is_cancelled()
    }
}

struct Ear<H> {
    hear: H,
    frames: usize,
    most: usize,
}

impl<H: FnMut(&[f32])> Sink for Ear<H> {
    fn push(&mut self, stereo: &[f32]) -> bool {
        let room = (self.most - self.frames) * STORED_CHANNELS;
        let taken = &stereo[..stereo.len().min(room)];
        (self.hear)(taken);
        self.frames += taken.len() / STORED_CHANNELS;
        taken.len() == stereo.len()
    }

    fn frames(&self) -> usize {
        self.frames
    }

    fn is_cancelled(&self) -> bool {
        false
    }
}

/// Stereo frames waiting for the resampler.
struct Pipeline<'a, S> {
    writer: S,
    resampler: Option<&'a mut Fft<f32>>,
    pending: Vec<f32>,
    out: Vec<f32>,
    /// Resampler startup delay still to discard, in frames.
    skip: usize,
    /// Source frames pushed in, used to compute the exact output length.
    source_frames: u64,
    ratio: f64,
    full: bool,
}

impl<S: Sink> Pipeline<'_, S> {
    fn push(&mut self, stereo: &[f32]) {
        self.source_frames += (stereo.len() / STORED_CHANNELS) as u64;
        match self.resampler.as_deref_mut() {
            None => {
                if !self.writer.push(stereo) {
                    self.full = true;
                }
            }
            Some(resampler) => {
                self.pending.extend_from_slice(stereo);
                while self.pending.len() / STORED_CHANNELS >= resampler.input_frames_next() {
                    let needed = resampler.input_frames_next();
                    let produced =
                        run_resampler(resampler, &self.pending, needed, None, &mut self.out);
                    self.pending.drain(..needed * STORED_CHANNELS);
                    if let Some(frames) = produced {
                        Self::emit(
                            &mut self.writer,
                            &mut self.skip,
                            &mut self.full,
                            &self.out[..frames * STORED_CHANNELS],
                            usize::MAX,
                        );
                    }
                }
            }
        }
    }

    /// Writes resampled frames, discarding the startup delay and never exceeding `limit` frames
    /// in total.
    fn emit(writer: &mut S, skip: &mut usize, full: &mut bool, mut frames: &[f32], limit: usize) {
        if *skip > 0 {
            let drop = (*skip * STORED_CHANNELS).min(frames.len());
            frames = &frames[drop..];
            *skip -= drop / STORED_CHANNELS;
        }
        let room = limit
            .saturating_sub(writer.frames())
            .saturating_mul(STORED_CHANNELS);
        let frames = &frames[..frames.len().min(room)];
        if !frames.is_empty() && !writer.push(frames) {
            *full = true;
        }
    }

    /// Flushes the resampler so the output has exactly `source_frames * ratio` frames.
    fn finish(mut self) -> S {
        if let Some(resampler) = self.resampler.as_deref_mut() {
            let expected = (self.source_frames as f64 * self.ratio).round() as usize;
            let mut guard = 0;
            while self.writer.frames() < expected && guard < 64 {
                guard += 1;
                let available = self.pending.len() / STORED_CHANNELS;
                let needed = resampler.input_frames_next();
                let take = available.min(needed);
                let produced =
                    run_resampler(resampler, &self.pending, take, Some(take), &mut self.out);
                self.pending.drain(..take * STORED_CHANNELS);
                if let Some(frames) = produced {
                    Self::emit(
                        &mut self.writer,
                        &mut self.skip,
                        &mut self.full,
                        &self.out[..frames * STORED_CHANNELS],
                        expected,
                    );
                } else {
                    break;
                }
            }
        }
        self.writer
    }
}

/// Runs one resampler step; returns the number of output frames written into `out`.
fn run_resampler(
    resampler: &mut Fft<f32>,
    input: &[f32],
    frames: usize,
    partial: Option<usize>,
    out: &mut Vec<f32>,
) -> Option<usize> {
    let needed = resampler.input_frames_next();
    let out_frames = resampler.output_frames_max();
    out.resize(out_frames * STORED_CHANNELS, 0.0);
    // The adapter must expose `needed` frames even for a partial final chunk.
    let mut scratch;
    let source: &[f32] = if input.len() >= needed * STORED_CHANNELS {
        &input[..needed * STORED_CHANNELS]
    } else {
        scratch = input[..frames * STORED_CHANNELS].to_vec();
        scratch.resize(needed * STORED_CHANNELS, 0.0);
        &scratch
    };
    let adapter_in = InterleavedSlice::new(source, STORED_CHANNELS, needed).ok()?;
    let mut adapter_out = InterleavedSlice::new_mut(out, STORED_CHANNELS, out_frames).ok()?;
    let indexing = Indexing {
        input_offset: 0,
        output_offset: 0,
        partial_len: partial,
        active_channels_mask: None,
    };
    resampler
        .process_into_buffer(&adapter_in, &mut adapter_out, Some(&indexing))
        .ok()
        .map(|(_, written)| written)
}

/// Decodes to the end, or until the sink has had enough. The flag tells whether the file broke off.
fn decode<S: Sink>(
    mut probed: Probed,
    writer: S,
    rate: u32,
    resampler: Option<&mut Fft<f32>>,
) -> (S, bool) {
    let source_rate = f64::from(probed.info.source_sample_rate);
    let skip = resampler.as_ref().map_or(0, |r| r.output_delay());
    let mut pipeline = Pipeline {
        writer,
        resampler,
        pending: Vec::with_capacity((RESAMPLE_CHUNK * 4) * STORED_CHANNELS),
        out: Vec::new(),
        skip,
        source_frames: 0,
        ratio: f64::from(rate) / source_rate,
        full: false,
    };
    let mut interleaved: Vec<f32> = Vec::new();
    let mut stereo: Vec<f32> = Vec::new();
    let mut failed = false;
    // Decoded frames so far, padding included.
    let mut at = 0u64;

    loop {
        if pipeline.writer.is_cancelled() || pipeline.full {
            break;
        }
        let packet = match probed.format.next_packet() {
            Ok(Some(packet)) => packet,
            Ok(None) => break,
            Err(SymphoniaError::IoError(e)) if e.kind() == std::io::ErrorKind::UnexpectedEof => {
                break;
            }
            Err(_) => {
                failed = true;
                break;
            }
        };
        if packet.track_id != probed.track_id {
            continue;
        }
        match probed.decoder.decode(&packet) {
            Ok(audio) => {
                let channels = audio.spec().channels().count().max(1);
                interleaved.resize(audio.samples_interleaved(), 0.0);
                audio.copy_to_slice_interleaved(&mut interleaved);
                to_stereo(&interleaved, channels, &mut stereo);
                let end = at + (stereo.len() / STORED_CHANNELS) as u64;
                pipeline.push(within(&stereo, at, probed.span));
                at = end;
            }
            // A corrupt frame: skip it, as players do.
            Err(SymphoniaError::DecodeError(_)) => continue,
            Err(_) => {
                failed = true;
                break;
            }
        }
    }

    (pipeline.finish(), failed)
}

/// The part of a decoded block, whose first frame is number `at`, that lies inside `span`.
fn within(stereo: &[f32], at: u64, span: Span) -> &[f32] {
    let frames = stereo.len() / STORED_CHANNELS;
    let index =
        |frame: u64| usize::try_from(frame.saturating_sub(at)).map_or(frames, |i| i.min(frames));
    let from = index(span.start);
    let to = span.end.map_or(frames, index).max(from);
    &stereo[from * STORED_CHANNELS..to * STORED_CHANNELS]
}

/// Mono is duplicated to both sides; more than two channels keep the first two (front L/R).
fn to_stereo(interleaved: &[f32], channels: usize, out: &mut Vec<f32>) {
    out.clear();
    match channels {
        1 => out.extend(interleaved.iter().flat_map(|&s| [s, s])),
        2 => out.extend_from_slice(interleaved),
        n => out.extend(
            interleaved
                .chunks_exact(n)
                .flat_map(|frame| [frame[0], frame[1]]),
        ),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mono_is_duplicated_and_surround_keeps_front_pair() {
        let mut out = Vec::new();
        to_stereo(&[0.1, 0.2], 1, &mut out);
        assert_eq!(out, vec![0.1, 0.1, 0.2, 0.2]);
        to_stereo(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0], 6, &mut out);
        assert_eq!(out, vec![1.0, 2.0]);
    }
}
