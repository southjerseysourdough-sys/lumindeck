//! Records the master output to a file.
//!
//! The audio thread copies what it plays into a queue (the tape) and nothing more. A normal thread
//! takes it from there and writes the file, so a slow disk never reaches the sound.

use std::fs::{File, OpenOptions};
use std::io::BufWriter;
use std::os::windows::fs::OpenOptionsExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

use hound::{SampleFormat, WavSpec, WavWriter};
use serde::{Deserialize, Serialize};

use crate::flac::FlacWriter;
use crate::output::{Engine, EngineError};
use crate::renderer::EngineCommand;

/// How much the tape holds, in seconds: how long the disk may take without a gap.
pub(crate) const TAPE_S: u32 = 5;
/// How often the tape is emptied.
const PAUSE: Duration = Duration::from_millis(20);
/// How often the file is brought up to date, so that it can be played after a crash.
const FLUSH: Duration = Duration::from_secs(5);
/// How long the audio thread gets to say that it has stopped. A device that is gone never does.
const LAST: Duration = Duration::from_millis(400);
/// A WAV file cannot be larger than 4 GB. The recording goes on in another one before that.
const LARGEST: u64 = 4_000_000_000;
const FULL_SCALE: f32 = 8_388_607.0;
/// `FILE_SHARE_READ` of Windows.
const SHARE_READ: u32 = 1;
/// Ends the name of a file that is not finished. It keeps the library away from it.
const UNFINISHED: &str = "part";

/// What the audio thread tells about the tape.
#[derive(Debug, Default)]
pub(crate) struct TapeState {
    pub(crate) on: AtomicBool,
    /// Frames that found no room on it.
    pub(crate) missed: AtomicU64,
}

#[derive(Debug, thiserror::Error)]
pub enum RecordError {
    #[error("A recording is running already")]
    Running,
    #[error("{0}")]
    Engine(#[from] EngineError),
    #[error("Could not start the recording: {0}")]
    Thread(String),
    #[error("The sound could not be packed: {0}")]
    Encode(String),
    #[error("{0}")]
    File(#[from] hound::Error),
}

impl From<std::io::Error> for RecordError {
    fn from(e: std::io::Error) -> Self {
        Self::File(hound::Error::IoError(e))
    }
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum RecordingFormat {
    #[default]
    Wav,
    /// The same sound in less space.
    Flac,
}

impl RecordingFormat {
    pub fn extension(self) -> &'static str {
        match self {
            Self::Wav => "wav",
            Self::Flac => "flac",
        }
    }
}

/// How far a recording is.
#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordingSnapshot {
    pub seconds: f64,
    /// What is missing because the disk was too slow, in seconds.
    pub missed: f64,
}

/// A recording that has ended.
#[derive(Debug)]
pub struct Recorded {
    /// The file, or the first of several if it got too long for one.
    pub path: PathBuf,
    pub files: usize,
    pub length: RecordingSnapshot,
    /// Why it ended by itself. What was recorded up to there is in the file.
    pub error: Option<RecordError>,
}

#[derive(Debug, Default)]
struct Progress {
    on: AtomicBool,
    frames: AtomicU64,
    missed: AtomicU64,
    rate: AtomicU32,
}

impl Progress {
    fn length(&self) -> RecordingSnapshot {
        let rate = f64::from(self.rate.load(Ordering::Relaxed).max(1));
        RecordingSnapshot {
            seconds: self.frames.load(Ordering::Relaxed) as f64 / rate,
            missed: self.missed.load(Ordering::Relaxed) as f64 / rate,
        }
    }
}

#[derive(Debug)]
struct Running {
    stop: Arc<AtomicBool>,
    thread: JoinHandle<()>,
}

/// Makes one recording at a time.
#[derive(Debug, Default)]
pub struct Recorder {
    running: Mutex<Option<Running>>,
    progress: Arc<Progress>,
}

impl Recorder {
    /// `None` while nothing is recorded.
    pub fn snapshot(&self) -> Option<RecordingSnapshot> {
        let progress = &self.progress;
        progress
            .on
            .load(Ordering::Acquire)
            .then(|| progress.length())
    }

    /// Starts a recording. `path` has no extension; it gets the one of the format. If there is a file
    /// of that name it gets another one. `ended` hears how it went, whether it was stopped or could not go on.
    pub fn start(
        &self,
        engine: &Arc<Engine>,
        path: &Path,
        format: RecordingFormat,
        ended: impl FnOnce(Recorded) + Send + 'static,
    ) -> Result<(), RecordError> {
        let mut running = self
            .running
            .lock()
            .map_err(|_| RecordError::Thread("it is not available".into()))?;
        if self.progress.on.load(Ordering::Acquire) {
            return Err(RecordError::Running);
        }
        let mut files = Files::create(path, format, engine.sample_rate(), LARGEST)?;
        let stop = Arc::new(AtomicBool::new(false));
        let progress = Arc::clone(&self.progress);
        progress.rate.store(engine.sample_rate(), Ordering::Relaxed);
        progress.frames.store(0, Ordering::Relaxed);
        progress.missed.store(0, Ordering::Relaxed);
        progress.on.store(true, Ordering::Release);
        let (engine, thread_stop) = (Arc::clone(engine), Arc::clone(&stop));
        let work = move || {
            let error = match engine.tape.lock() {
                Ok(mut tape) => {
                    let send = |on| engine.send(EngineCommand::Record { on });
                    let state = &engine.shared().tape;
                    run(&mut tape, state, send, &thread_stop, &progress, &mut files).err()
                }
                Err(_) => Some(RecordError::Thread("it is not available".into())),
            };
            let (first, count, unfinished) = files.finish();
            let recorded = Recorded {
                path: first,
                files: count,
                length: progress.length(),
                error: error.or(unfinished),
            };
            progress.on.store(false, Ordering::Release);
            ended(recorded);
        };
        let thread = std::thread::Builder::new()
            .name("lumindeck-recorder".into())
            .spawn(work)
            .map_err(|e| {
                self.progress.on.store(false, Ordering::Release);
                RecordError::Thread(e.to_string())
            })?;
        *running = Some(Running { stop, thread });
        Ok(())
    }

    /// Ends the recording, if there is one, and waits until the file is complete.
    pub fn stop(&self) {
        let running = self.running.lock().ok().and_then(|mut r| r.take());
        if let Some(Running { stop, thread }) = running {
            stop.store(true, Ordering::Release);
            let _ = thread.join();
        }
    }
}

impl Drop for Recorder {
    fn drop(&mut self) {
        self.stop();
    }
}

/// Writes what is on the tape until it is told to stop or the file cannot be written.
fn run(
    tape: &mut rtrb::Consumer<[f32; 2]>,
    state: &TapeState,
    send: impl Fn(bool) -> Result<(), EngineError>,
    stop: &AtomicBool,
    progress: &Progress,
    files: &mut Files,
) -> Result<(), RecordError> {
    // Left from the end of the last one.
    while tape.pop().is_ok() {}
    send(true)?;
    let mut flushed = Instant::now();
    let mut stopping: Option<Instant> = None;
    let mut told = false;
    loop {
        if stopping.is_none() && stop.load(Ordering::Acquire) {
            stopping = Some(Instant::now());
        }
        // A device that is gone takes no commands either, so this can fail for good.
        told = told || (stopping.is_some() && send(false).is_ok());
        // Asked before the tape is emptied, so that nothing can come after.
        let done = stopping.is_some_and(|since| {
            (told && !state.on.load(Ordering::Acquire)) || since.elapsed() > LAST
        });
        while let Ok(frame) = tape.pop() {
            if let Err(e) = files.write(frame) {
                let _ = send(false);
                return Err(e);
            }
            progress.frames.fetch_add(1, Ordering::Relaxed);
        }
        progress
            .missed
            .store(state.missed.load(Ordering::Relaxed), Ordering::Relaxed);
        if done {
            return Ok(());
        }
        if flushed.elapsed() > FLUSH {
            if let Err(e) = files.flush() {
                let _ = send(false);
                return Err(e);
            }
            flushed = Instant::now();
        }
        std::thread::sleep(PAUSE);
    }
}

enum Writer {
    Wav(WavWriter<BufWriter<File>>),
    Flac(Box<FlacWriter>),
}

impl Writer {
    fn new(file: File, format: RecordingFormat, rate: u32) -> Result<Self, RecordError> {
        let spec = WavSpec {
            channels: 2,
            sample_rate: rate,
            bits_per_sample: 24,
            sample_format: SampleFormat::Int,
        };
        Ok(match format {
            RecordingFormat::Wav => Self::Wav(WavWriter::new(BufWriter::new(file), spec)?),
            RecordingFormat::Flac => Self::Flac(Box::new(FlacWriter::new(file, rate)?)),
        })
    }

    fn write(&mut self, frame: [i32; 2]) -> Result<(), RecordError> {
        match self {
            Self::Wav(wav) => {
                for sample in frame {
                    wav.write_sample(sample)?;
                }
                Ok(())
            }
            Self::Flac(flac) => flac.write(frame),
        }
    }

    fn flush(&mut self) -> Result<(), RecordError> {
        match self {
            Self::Wav(wav) => Ok(wav.flush()?),
            Self::Flac(flac) => flac.flush(),
        }
    }

    fn finalize(self) -> Result<(), RecordError> {
        match self {
            Self::Wav(wav) => Ok(wav.finalize()?),
            Self::Flac(flac) => flac.finalize(),
        }
    }
}

/// The file being written, and those before it.
struct Files {
    base: PathBuf,
    format: RecordingFormat,
    first: PathBuf,
    count: usize,
    rate: u32,
    /// Frames that fit in one.
    most: u64,
    frames: u64,
    open: Option<(Writer, PathBuf)>,
}

impl Files {
    fn create(
        base: &Path,
        format: RecordingFormat,
        rate: u32,
        largest: u64,
    ) -> Result<Self, RecordError> {
        let mut name = base.as_os_str().to_owned();
        name.push(".");
        name.push(format.extension());
        let mut files = Self {
            base: name.into(),
            format,
            first: PathBuf::new(),
            count: 0,
            rate,
            most: match format {
                RecordingFormat::Wav => largest / 6,
                RecordingFormat::Flac => u64::MAX,
            },
            frames: 0,
            open: None,
        };
        files.next()?;
        Ok(files)
    }

    fn next(&mut self) -> Result<(), RecordError> {
        self.close()?;
        let base = match self.count {
            0 => self.base.clone(),
            n => named(&self.base, &format!(" part {}", n + 1)),
        };
        let path = free(&base);
        // Others may read it but not rename it, as another copy of the app would when it starts.
        let file = OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(SHARE_READ)
            .open(unfinished(&path))?;
        let writer = Writer::new(file, self.format, self.rate)?;
        if self.count == 0 {
            self.first.clone_from(&path);
        }
        self.open = Some((writer, path));
        self.count += 1;
        self.frames = 0;
        Ok(())
    }

    fn write(&mut self, frame: [f32; 2]) -> Result<(), RecordError> {
        if self.frames >= self.most {
            self.next()?;
        }
        if let Some((writer, _)) = &mut self.open {
            writer.write(frame.map(|s| (s.clamp(-1.0, 1.0) * FULL_SCALE).round() as i32))?;
        }
        self.frames += 1;
        Ok(())
    }

    fn flush(&mut self) -> Result<(), RecordError> {
        if let Some((writer, _)) = &mut self.open {
            writer.flush()?;
        }
        Ok(())
    }

    /// Completes the file and gives it its name.
    fn close(&mut self) -> Result<(), RecordError> {
        if let Some((writer, path)) = self.open.take() {
            let written = writer.finalize();
            // Also if the end is missing: the rest can be played.
            std::fs::rename(unfinished(&path), &path)?;
            written?;
        }
        Ok(())
    }

    fn finish(mut self) -> (PathBuf, usize, Option<RecordError>) {
        let error = self.close().err();
        (self.first, self.count, error)
    }
}

fn unfinished(path: &Path) -> PathBuf {
    let mut name = path.as_os_str().to_owned();
    name.push(".");
    name.push(UNFINISHED);
    name.into()
}

/// The path with something added to its name.
fn named(path: &Path, more: &str) -> PathBuf {
    let mut name = path.file_stem().unwrap_or_default().to_owned();
    name.push(more);
    if let Some(extension) = path.extension() {
        name.push(".");
        name.push(extension);
    }
    path.with_file_name(name)
}

/// This path, or one like it that no file has.
fn free(path: &Path) -> PathBuf {
    let taken = |path: &Path| path.exists() || unfinished(path).exists();
    if !taken(path) {
        return path.into();
    }
    (2..)
        .map(|n| named(path, &format!(" ({n})")))
        .find(|path| !taken(path))
        .unwrap_or_else(|| path.into())
}

/// Gives recordings their name that were cut off by a crash. They can be played up to a few seconds
/// before it. One that is being made is left alone. Tells how many there were.
pub fn rescue(folder: &Path) -> usize {
    let Ok(entries) = std::fs::read_dir(folder) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| path.extension().is_some_and(|e| e == UNFINISHED))
        .filter(|path| {
            let whole = path.with_extension("");
            whole.extension().is_some_and(|e| e == "wav" || e == "flac")
                && std::fs::rename(path, free_name(&whole)).is_ok()
        })
        .count()
}

/// Like [`free`], for a file whose unfinished self is there.
fn free_name(path: &Path) -> PathBuf {
    if path.exists() {
        free(path)
    } else {
        path.into()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::renderer::{EngineLink, create};
    use crate::track::{TrackBuffer, TrackWriter};

    const RATE: u32 = 48_000;

    fn folder(name: &str) -> PathBuf {
        let folder = std::env::temp_dir().join(format!("lumindeck-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }

    fn samples(path: &Path) -> Vec<i32> {
        let mut reader = hound::WavReader::open(path).unwrap();
        let spec = reader.spec();
        assert_eq!(
            (spec.channels, spec.sample_rate, spec.bits_per_sample),
            (2, RATE, 24)
        );
        reader.samples().map(Result::unwrap).collect()
    }

    #[test]
    fn a_wav_file_holds_exactly_what_was_played() {
        let folder = folder("record-wav");
        let (played, frames) = record(&folder, RecordingFormat::Wav, 3);
        let mut recorded = samples(&folder.join("a.wav"));
        assert_eq!(recorded.len(), 60_000);
        recorded.extend(samples(&folder.join("a part 2.wav")));
        recorded.extend(samples(&folder.join("a part 3.wav")));
        assert_eq!(recorded.len() as u64 / 2, frames);
        assert_in(&recorded, &played);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_flac_file_holds_exactly_what_was_played() {
        let folder = folder("record-flac");
        let (played, frames) = record(&folder, RecordingFormat::Flac, 1);
        let recorded = unpacked(&folder.join("a.flac"));
        assert_eq!(recorded.len() as u64 / 2, frames);
        assert_in(&recorded, &played);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// Decoded by the engine's own decoder, which keeps 24 bits as they are.
    fn unpacked(path: &Path) -> Vec<i32> {
        let sound = crate::decode_file(path, RATE).unwrap();
        let ready = sound.frames_ready();
        (0..ready as isize)
            .flat_map(|frame| sound.frame(frame, ready))
            .map(|s| (s * 8_388_608.0) as i32)
            .collect()
    }

    fn assert_in(recorded: &[i32], played: &[i32]) {
        let start = played
            .windows(64)
            .position(|w| w == &recorded[..64])
            .expect("starts with something that was played");
        assert!(recorded == &played[start..start + recorded.len()]);
    }

    #[test]
    fn flac_can_have_any_length_and_be_cut_off() {
        let folder = folder("flac");
        for frames in [0, 1, 63, 64, 4096, 4097, 9000] {
            let base = folder.join(frames.to_string());
            let mut files = Files::create(&base, RecordingFormat::Flac, RATE, LARGEST).unwrap();
            let sound = |i: usize| (i % 200) as f32 / 400.0;
            for i in 0..frames {
                files.write([sound(i), -sound(i)]).unwrap();
            }
            files.flush().unwrap();
            let path = base.with_extension("flac");
            // What a crash would leave: whole blocks, and a start that does not know the length.
            let cut_off = std::fs::read(unfinished(&path)).unwrap();
            assert!(files.finish().2.is_none());
            if frames > 0 {
                let found = unpacked(&path);
                assert_eq!(found.len() / 2, padded(frames));
                for (i, pair) in found.as_chunks::<2>().0.iter().take(frames).enumerate() {
                    let wanted = (sound(i) * FULL_SCALE).round() as i32;
                    assert_eq!(*pair, [wanted, -wanted]);
                }
            }
            if frames >= 4096 {
                let path = folder.join("cut off.flac");
                std::fs::write(&path, cut_off).unwrap();
                assert_eq!(unpacked(&path).len() / 2, frames / 4096 * 4096);
            }
        }
        std::fs::remove_dir_all(&folder).unwrap();
    }

    /// The last block has at least 64 frames.
    fn padded(frames: usize) -> usize {
        match frames % 4096 {
            0 => frames,
            rest => frames - rest + rest.max(64),
        }
    }

    /// Records noise and gives all that was played meanwhile, and how many frames were recorded.
    fn record(folder: &Path, format: RecordingFormat, wanted: usize) -> (Vec<i32>, u64) {
        let (mut renderer, link) = create(RATE);
        let EngineLink {
            mut commands,
            mut tape,
            shared,
            ..
        } = link;
        let buffer = Arc::new(TrackBuffer::new(RATE, RATE as usize * 60));
        let mut writer = TrackWriter::new(buffer.clone());
        let noise: Vec<f32> = (0..RATE * 120)
            .map(|i| (i.wrapping_mul(2_654_435_761) >> 8) as f32 / 16_777_216.0 - 0.5)
            .collect();
        writer.push_interleaved(&noise);
        writer.finish();
        for command in [
            EngineCommand::Load {
                deck: 0,
                track: buffer,
            },
            EngineCommand::Play { deck: 0 },
        ] {
            commands.push(command).unwrap();
        }
        let commands = Mutex::new(commands);
        let send = |on| {
            let command = EngineCommand::Record { on };
            let mut commands = commands.lock().unwrap();
            commands.push(command).map_err(|_| EngineError::QueueFull)
        };
        let (stop, over) = (AtomicBool::new(false), AtomicBool::new(false));
        let progress = Progress::default();
        let mut files = Files::create(&folder.join("a"), format, RATE, 6 * 30_000).unwrap();
        let played = std::thread::scope(|scope| {
            let player = scope.spawn(|| {
                let mut played = Vec::new();
                let mut block = [0.0; 960];
                while !over.load(Ordering::Acquire) {
                    renderer.process(&mut block, 0);
                    played.extend(block.map(|s| (s * FULL_SCALE).round() as i32));
                    std::thread::sleep(Duration::from_millis(1));
                }
                played
            });
            let recorder =
                scope.spawn(|| run(&mut tape, &shared.tape, send, &stop, &progress, &mut files));
            while progress.frames.load(Ordering::Relaxed) < 70_000 {
                std::thread::sleep(Duration::from_millis(5));
            }
            stop.store(true, Ordering::Release);
            recorder.join().unwrap().unwrap();
            over.store(true, Ordering::Release);
            player.join().unwrap()
        });
        let (first, count, error) = files.finish();
        assert!(error.is_none());
        let name = format!("a.{}", format.extension());
        assert_eq!((first, count), (folder.join(name), wanted));
        assert_eq!(shared.tape.missed.load(Ordering::Relaxed), 0);
        (played, progress.frames.load(Ordering::Relaxed))
    }

    #[test]
    fn it_can_be_stopped_when_the_device_is_gone() {
        let folder = folder("gone");
        let (_renderer, mut link) = create(RATE);
        // Nobody takes the commands, and there is no room for the one to stop.
        let first = AtomicBool::new(true);
        let send = |_| match first.swap(false, Ordering::Relaxed) {
            true => Ok(()),
            false => Err(EngineError::QueueFull),
        };
        link.shared.tape.on.store(true, Ordering::Relaxed);
        let mut files =
            Files::create(&folder.join("c"), RecordingFormat::Wav, RATE, LARGEST).unwrap();
        let (stop, progress) = (AtomicBool::new(true), Progress::default());
        let state = &link.shared.tape;
        run(&mut link.tape, state, send, &stop, &progress, &mut files).unwrap();
        assert!(files.finish().2.is_none());
        assert!(samples(&folder.join("c.wav")).is_empty());
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn an_unfinished_file_can_be_played_after_a_crash_and_nothing_is_overwritten() {
        let folder = folder("rescue");
        let path = folder.join("b.wav");
        std::fs::write(&path, "older").unwrap();
        let mut files =
            Files::create(&folder.join("b"), RecordingFormat::Wav, RATE, LARGEST).unwrap();
        files.write([0.5, -2.0]).unwrap();
        files.flush().unwrap();
        assert_eq!(rescue(&folder), 0, "it is not finished yet");
        // What is there after a crash.
        let cut_off = folder.join("b (2).wav.part");
        let there = std::fs::read(&cut_off).unwrap();
        drop(files);
        std::fs::write(&cut_off, there).unwrap();
        assert!(!folder.join("b (2).wav").exists());
        assert_eq!(rescue(&folder), 1);
        assert_eq!(samples(&folder.join("b (2).wav")), [4_194_304, -8_388_607]);
        assert_eq!(std::fs::read(&path).unwrap(), b"older");
        assert_eq!(rescue(&folder), 0);
        assert_eq!(rescue(&folder.join("nowhere")), 0);
        let _ = std::fs::remove_dir_all(&folder);
    }
}
