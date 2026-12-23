//! App-wide state owned by Tauri.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::thread::JoinHandle;
use std::time::Duration;

use lumindeck_engine::mixer::PhonesOutput;
use lumindeck_engine::output::BUFFER_MS;
use lumindeck_engine::{
    DeckSnapshot, Engine, EngineCommand, MAX_DECKS, MixerSnapshot, OutputConfig, Recorder,
    RecordingFormat, TrackBuffer, TrackInfo, load_track,
};
use lumindeck_library::{FolderWatch, HOT_CUES, HotCue, Library, LocalFolder, Scan, Track};
use tauri::ipc::Channel;

use crate::analysis::{self, TrackAnalysis};
use crate::commands::VISIBLE_DECKS;
use crate::ipc::{
    AnalysisDto, EngineEvent, FolderDto, LibraryDto, LibraryTrackDto, LoadedTrackDto, OutputState,
    RecordedDto, ScanDto,
};
use crate::queue::Queue;
use crate::settings::Settings;

/// Publisher tick: about 60 Hz. The UI interpolates between ticks.
const TICK: Duration = Duration::from_micros(16_667);
/// Stats go out every Nth tick (about 4 Hz).
const STATS_EVERY: u32 = 15;
/// Long enough for a pause to fade out, or for new mixer settings to settle.
const SETTLE: Duration = Duration::from_millis(40);

struct Publisher {
    stop: Arc<AtomicBool>,
    thread: Option<JoinHandle<()>>,
}

impl Drop for Publisher {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Release);
        if let Some(t) = self.thread.take() {
            let _ = t.join();
        }
    }
}

/// The running engine, replaced when the output settings change. Empty while switching or when no
/// device could be opened.
#[derive(Clone, Default)]
struct EngineSlot(Arc<RwLock<Option<Arc<Engine>>>>);

impl EngineSlot {
    fn get(&self) -> Option<Arc<Engine>> {
        self.0.read().ok()?.clone()
    }

    fn replace(&self, engine: Option<Arc<Engine>>) -> Option<Arc<Engine>> {
        std::mem::replace(&mut *self.0.write().ok()?, engine)
    }
}

#[derive(Default)]
struct Output {
    settings: Settings,
    settings_path: Option<PathBuf>,
    /// Why the engine is not running.
    error: Option<String>,
    /// Something the user should know although audio works.
    notice: Option<String>,
    /// What was playing when audio went down, until an output opens again.
    suspended: Option<Performance>,
}

/// A track on a deck, kept so its decoder can be cancelled and so it can move to a new engine.
struct DeckTrack {
    buffer: Arc<TrackBuffer>,
    info: TrackInfo,
    analysis: Arc<TrackAnalysis>,
}

impl DeckTrack {
    fn new(
        buffer: Arc<TrackBuffer>,
        info: TrackInfo,
        library: Option<&Arc<Library>>,
    ) -> Result<Self, String> {
        let analysis = analysis::start(&buffer, &info.path, library)?;
        Ok(Self {
            buffer,
            info,
            analysis,
        })
    }

    fn dto(&self, deck: usize) -> LoadedTrackDto {
        LoadedTrackDto {
            deck,
            track_id: self.buffer.id(),
            info: self.info.clone(),
            sample_rate: self.buffer.sample_rate(),
        }
    }
}

type Decks = [Option<DeckTrack>; MAX_DECKS];

/// What has to look the same after the engine restarts.
struct Performance {
    decks: Vec<DeckSnapshot>,
    mixer: MixerSnapshot,
}

impl Performance {
    fn capture(engine: &Engine) -> Self {
        Self {
            decks: (0..MAX_DECKS).filter_map(|d| engine.deck(d)).collect(),
            mixer: engine.mixer(),
        }
    }

    /// Sets a fresh engine up as captured. A track that has to be decoded again for a new sample
    /// rate but cannot be read any more leaves its deck empty.
    fn restore(
        &self,
        engine: &Engine,
        tracks: &mut Decks,
        library: Option<&Arc<Library>>,
    ) -> Result<(), String> {
        let send = |command| engine.send(command).map_err(|e| e.to_string());
        let mut mixer = self.mixer;
        if mixer.phones.output == PhonesOutput::Outputs34 && engine.info().channels < 4 {
            mixer.phones.output = PhonesOutput::Off;
        }
        for control in mixer.controls() {
            send(EngineCommand::Mixer(control))?;
        }
        // Let the levels arrive before any deck makes a sound.
        std::thread::sleep(SETTLE);
        let rate = engine.sample_rate();
        for (deck, (was, slot)) in self.decks.iter().zip(tracks).enumerate() {
            send(EngineCommand::SetPitch {
                deck,
                ratio: was.pitch,
            })?;
            send(EngineCommand::KeyLock {
                deck,
                on: was.key_lock,
            })?;
            send(EngineCommand::KeyShift {
                deck,
                semitones: was.key_shift,
            })?;
            let Some(track) = slot else { continue };
            if track.buffer.sample_rate() != rate {
                track.buffer.cancel();
                let reloaded = load_track(&track.info.path, rate)
                    .map_err(|e| e.to_string())
                    .and_then(|loaded| {
                        // The names come from the tags, which the engine does not read.
                        let info = TrackInfo {
                            title: track.info.title.clone(),
                            artist: track.info.artist.clone(),
                            ..loaded.info
                        };
                        DeckTrack::new(loaded.buffer, info, library)
                    });
                match reloaded {
                    Ok(reloaded) => *track = reloaded,
                    Err(_) => {
                        *slot = None;
                        continue;
                    }
                }
            }
            send(EngineCommand::Load {
                deck,
                track: Arc::clone(&track.buffer),
            })?;
            let moved = f64::from(rate) / f64::from(was.sample_rate.max(1));
            send(EngineCommand::SetCue {
                deck,
                frame: was.cue * moved,
            })?;
            send(EngineCommand::Seek {
                deck,
                frame: was.position * moved,
            })?;
            if was.loop_end > 0.0 {
                send(EngineCommand::SetLoop {
                    deck,
                    start: was.loop_start * moved,
                    end: was.loop_end * moved,
                })?;
                if !was.looping {
                    send(EngineCommand::ExitLoop { deck })?;
                }
            }
            if was.reverse {
                send(EngineCommand::Reverse { deck, on: true })?;
            }
            // A cue that was held is let go: its key will not come up on the new engine.
            if was.playing && !was.previewing {
                send(EngineCommand::Play { deck })?;
            }
        }
        // Once everything plays, so that a deck finds the one it follows.
        for (deck, was) in self.decks.iter().enumerate().filter(|(_, was)| was.sync) {
            send(EngineCommand::Sync { deck, on: was.sync })?;
        }
        // The first states the UI sees should already show the tracks back in place.
        std::thread::sleep(SETTLE);
        Ok(())
    }
}

#[derive(Default)]
pub struct AppState {
    /// The page was asked whether to close, and has not said no.
    pub asked_to_close: AtomicBool,
    engine: EngineSlot,
    /// Locked for the whole of a switch, so two cannot overlap. Lock order: output, then tracks.
    output: Mutex<Output>,
    tracks: Mutex<Decks>,
    publisher: Mutex<Option<Publisher>>,
    recorder: Arc<Recorder>,
    /// Held while the folders are looked through.
    scanning: Mutex<()>,
    /// Start and brake time of the motors, once the page has set them.
    motor: Mutex<Option<(f64, f64)>>,
    /// Set once at startup; the reason if it could not be opened.
    library: OnceLock<Result<Arc<Library>, String>>,
    /// Tells when the folders change. Without it they are only looked through at the start.
    watch: OnceLock<FolderWatch>,
    /// Analyses the tracks in the folders.
    queue: OnceLock<Queue>,
    pub midi: lumindeck_midi::Controllers,
}

const POISONED: &str = "The audio state is unavailable; restart the app";

impl AppState {
    /// Opens the library. Without one the app works, but remembers nothing.
    pub fn open_library(&self, path: Option<PathBuf>) {
        self.library.get_or_init(|| {
            let path = path.ok_or("Windows did not say where to keep it")?;
            Library::open(&path)
                .map(Arc::new)
                .map_err(|e| e.to_string())
        });
    }

    fn library(&self) -> Option<&Arc<Library>> {
        self.library.get()?.as_ref().ok()
    }

    pub fn open_library_or_why(&self) -> Result<&Arc<Library>, String> {
        self.library().ok_or_else(|| {
            self.library_error()
                .unwrap_or_else(|| "The library is not open".into())
        })
    }

    /// Calls `changed` whenever something happens in the DJ's folders.
    pub fn watch_library(&self, changed: impl Fn() + Send + 'static) {
        match FolderWatch::start(changed) {
            Ok(watch) => {
                let _ = self.watch.set(watch);
                self.watch_folders();
            }
            Err(e) => eprintln!("Library: {e}"),
        }
    }

    /// Watches the folders the library has now.
    fn watch_folders(&self) {
        let (Some(watch), Some(library)) = (self.watch.get(), self.library()) else {
            return;
        };
        match library.folders() {
            Ok(folders) => watch.set_folders(folders.into_iter().map(Into::into).collect()),
            Err(e) => eprintln!("Library: {e}"),
        }
    }

    /// Gets ready to analyse the library. `tell` hears how far it is.
    pub fn analyse_library(&self, tell: Box<dyn Fn(AnalysisDto) + Send + Sync>) {
        let Some(library) = self.library() else {
            return;
        };
        match Queue::start(Arc::clone(library), tell) {
            Ok(queue) => {
                let _ = self.queue.set(queue);
            }
            Err(e) => eprintln!("{e}"),
        }
    }

    pub fn pause_analysis(&self, paused: bool) -> Result<AnalysisDto, String> {
        self.queue
            .get()
            .ok_or("The library cannot be analysed")?
            .pause(paused)
    }

    /// Has the tracks analysed that are new or changed, and no longer those that are gone.
    fn analyse_changes(&self) -> Result<(), String> {
        self.queue.get().map_or(Ok(()), Queue::refill)
    }

    pub fn add_folder(&self, folder: &Path) -> Result<(), String> {
        let library = self.open_library_or_why()?;
        library.add_folder(folder).map_err(|e| e.to_string())?;
        self.watch_folders();
        Ok(())
    }

    pub fn remove_folder(&self, folder: &Path) -> Result<(), String> {
        let library = self.open_library_or_why()?;
        library.remove_folder(folder).map_err(|e| e.to_string())?;
        self.watch_folders();
        self.analyse_changes()
    }

    pub fn library_contents(&self) -> Result<LibraryDto, String> {
        let library = self.open_library_or_why()?;
        let folders = library.folders().map_err(|e| e.to_string())?;
        let tracks = library.tracks().map_err(|e| e.to_string())?;
        let folder = |path: String| FolderDto {
            found: Path::new(&path).is_dir(),
            path,
        };
        let unreadable = self.queue.get().map(Queue::unreadable).unwrap_or_default();
        let track = |track: Track| LibraryTrackDto {
            unreadable: unreadable.contains(Path::new(&track.path)),
            ..track.into()
        };
        Ok(LibraryDto {
            folders: folders.into_iter().map(folder).collect(),
            tracks: tracks.into_iter().map(track).collect(),
        })
    }

    /// Looks through all folders, one scan at a time. `report` hears about one folder after another.
    pub fn scan_library(&self, mut report: impl FnMut(usize, usize)) -> Result<ScanDto, String> {
        let library = self.open_library_or_why()?;
        let _one_at_a_time = self.scanning.lock().map_err(|_| POISONED)?;
        let mut all = Scan::default();
        for folder in library.folders().map_err(|e| e.to_string())? {
            let scan = library
                .scan(&LocalFolder(folder.into()), &mut report)
                .map_err(|e| e.to_string())?;
            all.read += scan.read;
            all.gone += scan.gone;
            all.moved += scan.moved;
            all.unread += scan.unread;
            self.analyse_changes()?;
        }
        Ok(all.into())
    }

    pub fn library_error(&self) -> Option<String> {
        self.library.get()?.as_ref().err().cloned()
    }

    /// Opens the saved output, or the Windows default if that is not possible right now.
    pub fn start(&self, settings_path: Option<PathBuf>) -> Result<(), String> {
        let mut output = self.output.lock().map_err(|_| POISONED)?;
        match settings_path.as_deref().map(Settings::load).transpose() {
            Ok(settings) => output.settings = settings.unwrap_or_default(),
            Err(e) => {
                output.notice = Some(format!("The saved settings could not be read: {e}"));
            }
        }
        output.settings_path = settings_path;

        let saved = output.settings.output.clone();
        let engine = Engine::start(saved.clone()).or_else(|e| {
            if saved == OutputConfig::default() {
                return Err(e);
            }
            // The saved choice stays in the file for when the device is back.
            let engine = Engine::start(OutputConfig::default())?;
            output.notice = Some(format!(
                "The saved audio output could not be opened: {e}. Using the Windows default."
            ));
            output.settings.output = OutputConfig::default();
            Ok(engine)
        });
        match engine {
            Ok(engine) => {
                self.engine.replace(Some(Arc::new(engine)));
            }
            Err(e) => output.error = Some(e.to_string()),
        }
        Ok(())
    }

    pub fn set_motor(&self, start: f64, brake: f64) -> Result<(), String> {
        *self.motor.lock().map_err(|_| POISONED)? = Some((start, brake));
        match self.engine.get() {
            Some(engine) => self.send_motor(&engine),
            None => Ok(()),
        }
    }

    fn send_motor(&self, engine: &Engine) -> Result<(), String> {
        let motor = *self.motor.lock().map_err(|_| POISONED)?;
        let Some((start, brake)) = motor else {
            return Ok(());
        };
        engine
            .send(EngineCommand::Motor { start, brake })
            .map_err(|e| e.to_string())
    }

    pub fn engine(&self) -> Result<Arc<Engine>, String> {
        self.engine
            .get()
            .ok_or_else(|| "The audio engine is not running".into())
    }

    pub fn send(&self, command: EngineCommand) -> Result<(), String> {
        self.engine()?.send(command).map_err(|e| e.to_string())
    }

    /// Records the master to a file; `path` is without its extension. `ended` hears how it went.
    pub fn start_recording(
        &self,
        path: &Path,
        format: RecordingFormat,
        ended: impl FnOnce(RecordedDto) + Send + 'static,
    ) -> Result<(), String> {
        // Not while the output is being switched.
        let _output = self.output.lock().map_err(|_| POISONED)?;
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder).map_err(|e| e.to_string())?;
        }
        self.recorder
            .start(&self.engine()?, path, format, |recorded| {
                ended(recorded.into())
            })
            .map_err(|e| e.to_string())
    }

    /// Ends the recording and waits until the file is complete.
    pub fn stop_recording(&self) {
        self.recorder.stop();
    }

    /// Whether closing now would cut something off: a deck that plays, or a recording.
    pub fn busy(&self) -> bool {
        self.recorder.snapshot().is_some()
            || self.engine.get().is_some_and(|engine| {
                (0..VISIBLE_DECKS).any(|deck| engine.deck(deck).is_some_and(|now| now.playing))
            })
    }

    pub fn output_state(&self) -> Result<OutputState, String> {
        let output = self.output.lock().map_err(|_| POISONED)?;
        Ok(self.describe(&output))
    }

    fn describe(&self, output: &Output) -> OutputState {
        OutputState {
            config: output.settings.output.clone(),
            info: self.engine.get().map(|e| e.info().clone()),
            error: output.error.clone(),
            notice: output.notice.clone(),
        }
    }

    /// Moves the performance to another output: tracks, positions and the mixer carry over. If the
    /// new output cannot be opened the previous one comes back and the reason is returned.
    pub fn set_output(
        &self,
        config: OutputConfig,
    ) -> Result<(OutputState, Vec<LoadedTrackDto>, Option<String>), String> {
        if !BUFFER_MS.contains(&config.buffer_ms) {
            return Err("That buffer size is not supported".into());
        }
        let mut output = self.output.lock().map_err(|_| POISONED)?;
        let mut tracks = self.tracks.lock().map_err(|_| POISONED)?;

        let old = self.engine.get();
        let performance = match &old {
            Some(old) => Some(Performance::capture(old)),
            None => output.suspended.take(),
        };
        if let (Some(old), Some(performance)) = (&old, &performance) {
            // Fade out instead of cutting the sound off mid-wave.
            for (deck, _) in performance.decks.iter().enumerate().filter(|d| d.1.playing) {
                let _ = old.send(EngineCommand::Pause { deck });
            }
            std::thread::sleep(SETTLE);
            // The new output can have another sample rate, which one file cannot hold.
            self.recorder.stop();
            self.engine.replace(None);
            // The device must be free before it can be opened again.
            old.shutdown();
        }

        output.notice = None;
        let previous = output.settings.output.clone();
        let (engine, refusal) = match Engine::start(config.clone()) {
            Ok(engine) => {
                output.settings.output = config;
                if let Some(path) = &output.settings_path
                    && let Err(e) = output.settings.save(path)
                {
                    output.notice = Some(format!("The audio settings could not be saved: {e}"));
                }
                (Ok(engine), None)
            }
            Err(e) if old.is_some() => (Engine::start(previous), Some(e.to_string())),
            Err(e) => (Err(e), None),
        };
        let restored = engine.map_err(|e| e.to_string()).and_then(|engine| {
            self.send_motor(&engine)?;
            if let Some(performance) = &performance {
                performance.restore(&engine, &mut tracks, self.library())?;
            }
            Ok(engine)
        });
        match restored {
            Ok(engine) => {
                self.engine.replace(Some(Arc::new(engine)));
                output.error = None;
            }
            Err(e) => {
                output.error = Some(e);
                output.suspended = performance;
            }
        }
        let loaded = tracks
            .iter()
            .enumerate()
            .filter_map(|(deck, track)| track.as_ref().map(|t| t.dto(deck)))
            .collect();
        Ok((self.describe(&output), loaded, refusal))
    }

    /// Puts a freshly decoded track on a deck and returns what the UI shows for it.
    pub fn load_deck(
        &self,
        deck: usize,
        buffer: Arc<TrackBuffer>,
        info: TrackInfo,
    ) -> Result<LoadedTrackDto, String> {
        let track = DeckTrack::new(buffer, info, self.library())?;
        let dto = track.dto(deck);
        self.set_track(deck, Some(track))?;
        Ok(dto)
    }

    pub fn unload_deck(&self, deck: usize) -> Result<(), String> {
        self.set_track(deck, None)
    }

    pub fn analysis(&self, deck: usize, track_id: u64) -> Result<Arc<TrackAnalysis>, String> {
        self.with_track(deck, track_id, |track| Arc::clone(&track.analysis))
    }

    fn with_track<T>(
        &self,
        deck: usize,
        track_id: u64,
        read: impl FnOnce(&DeckTrack) -> T,
    ) -> Result<T, String> {
        let tracks = self.tracks.lock().map_err(|_| POISONED)?;
        tracks
            .get(deck)
            .and_then(Option::as_ref)
            .filter(|track| track.buffer.id() == track_id)
            .map(read)
            .ok_or_else(|| "That track is no longer on the deck".into())
    }

    /// The saved hot cues of the track on a deck. None without a library.
    pub fn hot_cues(
        &self,
        deck: usize,
        track_id: u64,
    ) -> Result<[Option<HotCue>; HOT_CUES], String> {
        let path = self.with_track(deck, track_id, |track| track.info.path.clone())?;
        match self.library() {
            Some(library) => library.hot_cues(&path).map_err(|e| e.to_string()),
            None => Ok([None; HOT_CUES]),
        }
    }

    pub fn save_hot_cue(
        &self,
        deck: usize,
        track_id: u64,
        slot: usize,
        cue: Option<HotCue>,
    ) -> Result<(), String> {
        let path = self.with_track(deck, track_id, |track| track.info.path.clone())?;
        self.open_library_or_why()?
            .set_hot_cue(&path, slot, cue)
            .map_err(|e| e.to_string())
    }

    /// Keeps the control-side reference in step with commands accepted by the engine.
    fn set_track(&self, deck: usize, track: Option<DeckTrack>) -> Result<(), String> {
        let mut tracks = self.tracks.lock().map_err(|_| POISONED)?;
        let slot = tracks.get_mut(deck).ok_or("Deck does not exist")?;
        let engine = self.engine()?;
        let command = match &track {
            Some(track) if track.buffer.sample_rate() != engine.sample_rate() => {
                return Err("The audio output changed while the track was loading".into());
            }
            Some(track) => EngineCommand::Load {
                deck,
                track: Arc::clone(&track.buffer),
            },
            None => EngineCommand::Unload { deck },
        };
        engine.send(command).map_err(|e| e.to_string())?;
        if let Some(old) = std::mem::replace(slot, track) {
            old.buffer.cancel();
        }
        Ok(())
    }

    pub fn subscribe(&self, channel: Channel<EngineEvent>) -> Result<(), String> {
        let slot = self.engine.clone();
        let recorder = Arc::clone(&self.recorder);
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let thread = std::thread::Builder::new()
            .name("lumindeck-publisher".into())
            .spawn(move || {
                let mut tick: u32 = 0;
                while !thread_stop.load(Ordering::Acquire) {
                    // There is nothing to report while the output is being switched.
                    if let Some(engine) = slot.get() {
                        let decks = (0..VISIBLE_DECKS).filter_map(|d| engine.deck(d)).collect();
                        let stats = tick.is_multiple_of(STATS_EVERY).then(|| engine.stats());
                        let event = EngineEvent {
                            sent_at_ns: engine.now_ns(),
                            decks,
                            mixer: engine.mixer(),
                            stats,
                            recording: recorder.snapshot(),
                        };
                        if channel.send(event).is_err() {
                            // The webview went away (reload); it will subscribe again.
                            break;
                        }
                    }
                    tick = tick.wrapping_add(1);
                    std::thread::sleep(TICK);
                }
            })
            .map_err(|e| format!("Could not start the state publisher: {e}"))?;
        let mut publisher = self
            .publisher
            .lock()
            .map_err(|_| "State publisher lock poisoned".to_string())?;
        // Replacing drops (stops and joins) the previous publisher.
        *publisher = Some(Publisher {
            stop,
            thread: Some(thread),
        });
        Ok(())
    }
}
