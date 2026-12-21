//! App-wide state owned by Tauri.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;

use lumindeck_engine::{Engine, EngineCommand, MAX_DECKS, OutputConfig, TrackBuffer};
use tauri::ipc::Channel;

use crate::commands::VISIBLE_DECKS;
use crate::ipc::EngineEvent;

/// Publisher tick: about 60 Hz. The UI interpolates between ticks.
const TICK: Duration = Duration::from_micros(16_667);
/// Stats go out every Nth tick (about 4 Hz).
const STATS_EVERY: u32 = 15;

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

pub struct AppState {
    pub engine: Option<Arc<Engine>>,
    pub engine_error: Option<String>,
    /// Tracks currently on each deck, kept so a replaced track's decoder can be cancelled.
    tracks: Mutex<[Option<Arc<TrackBuffer>>; MAX_DECKS]>,
    publisher: Mutex<Option<Publisher>>,
}

impl AppState {
    pub fn new() -> Self {
        let (engine, engine_error) = match Engine::start(OutputConfig::default()) {
            Ok(engine) => (Some(Arc::new(engine)), None),
            Err(e) => (None, Some(e.to_string())),
        };
        Self {
            engine,
            engine_error,
            tracks: Mutex::new(Default::default()),
            publisher: Mutex::new(None),
        }
    }

    pub fn engine(&self) -> Result<&Arc<Engine>, String> {
        self.engine.as_ref().ok_or_else(|| {
            self.engine_error
                .clone()
                .unwrap_or_else(|| "The audio engine is not running".into())
        })
    }

    pub fn send(&self, command: EngineCommand) -> Result<(), String> {
        self.engine()?.send(command).map_err(|e| e.to_string())
    }

    /// Keep the control-side reference in step with commands accepted by the engine.
    pub fn set_track(&self, deck: usize, track: Option<&Arc<TrackBuffer>>) -> Result<(), String> {
        let mut tracks = self
            .tracks
            .lock()
            .map_err(|_| "The track registry is unavailable")?;
        let slot = tracks.get_mut(deck).ok_or("Deck does not exist")?;
        let command = match track {
            Some(track) => EngineCommand::Load {
                deck,
                track: Arc::clone(track),
            },
            None => EngineCommand::Unload { deck },
        };
        self.send(command)?;
        if let Some(old) = std::mem::replace(slot, track.cloned()) {
            old.cancel();
        }
        Ok(())
    }

    pub fn subscribe(&self, channel: Channel<EngineEvent>) -> Result<(), String> {
        let engine = Arc::clone(self.engine()?);
        let stop = Arc::new(AtomicBool::new(false));
        let thread_stop = Arc::clone(&stop);
        let thread = std::thread::Builder::new()
            .name("lumindeck-publisher".into())
            .spawn(move || {
                let mut tick: u32 = 0;
                while !thread_stop.load(Ordering::Acquire) {
                    let decks = (0..VISIBLE_DECKS).filter_map(|d| engine.deck(d)).collect();
                    let stats = tick.is_multiple_of(STATS_EVERY).then(|| engine.stats());
                    let event = EngineEvent {
                        sent_at_ns: engine.now_ns(),
                        decks,
                        mixer: engine.mixer(),
                        stats,
                    };
                    if channel.send(event).is_err() {
                        // The webview went away (reload); it will subscribe again.
                        break;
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
