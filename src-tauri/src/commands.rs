//! Tauri commands: the only way the webview talks to the engine.

use std::path::PathBuf;
use std::sync::Arc;

use lumindeck_engine::{EngineCommand, MAX_DECKS, load_track};
use tauri::ipc::Channel;
use tauri::{AppHandle, State};

use crate::ipc::{AppInfo, EngineEvent, LoadedTrackDto};
use crate::state::AppState;

type CmdResult<T> = Result<T, String>;

/// Decks shown in the UI this phase. The engine is sized for [`MAX_DECKS`].
pub const VISIBLE_DECKS: usize = 1;

fn check_deck(deck: usize) -> CmdResult<()> {
    if deck < VISIBLE_DECKS {
        Ok(())
    } else {
        Err(format!("Deck {} does not exist", deck + 1))
    }
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> AppInfo {
    let package = app.package_info();
    AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        output: state.engine.as_ref().map(|e| e.info().clone()),
        engine_error: state.engine_error.clone(),
        deck_count: VISIBLE_DECKS.min(MAX_DECKS),
    }
}

#[tauri::command]
pub async fn load_track_cmd(
    state: State<'_, AppState>,
    deck: usize,
    path: String,
) -> CmdResult<LoadedTrackDto> {
    check_deck(deck)?;
    let engine = state.engine()?;
    let rate = engine.sample_rate();
    let path = PathBuf::from(path);
    let loaded = tauri::async_runtime::spawn_blocking(move || load_track(&path, rate))
        .await
        .map_err(|e| format!("Loading stopped unexpectedly: {e}"))?
        .map_err(|e| e.to_string())?;
    let track_id = loaded.buffer.id();
    state.replace_track(deck, Some(Arc::clone(&loaded.buffer)));
    engine
        .send(EngineCommand::Load {
            deck,
            track: loaded.buffer,
        })
        .map_err(|e| e.to_string())?;
    // The worker finishes on its own; dropping the handle detaches it.
    drop(loaded.worker);
    Ok(LoadedTrackDto {
        deck,
        track_id,
        info: loaded.info,
        sample_rate: rate,
    })
}

#[tauri::command]
pub fn unload_track(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.replace_track(deck, None);
    state.send(EngineCommand::Unload { deck })
}

#[tauri::command]
pub fn play(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Play { deck })
}

#[tauri::command]
pub fn pause(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Pause { deck })
}

#[tauri::command]
pub fn seek(state: State<'_, AppState>, deck: usize, seconds: f64) -> CmdResult<()> {
    check_deck(deck)?;
    if !seconds.is_finite() {
        return Err("Invalid seek position".into());
    }
    let rate = f64::from(state.engine()?.sample_rate());
    state.send(EngineCommand::Seek {
        deck,
        frame: (seconds * rate).max(0.0),
    })
}

#[tauri::command]
pub fn reset_stats(state: State<'_, AppState>) -> CmdResult<()> {
    state.send(EngineCommand::ResetCounters)
}

/// Starts (or restarts) the state stream to the webview.
#[tauri::command]
pub fn subscribe_engine(
    state: State<'_, AppState>,
    channel: Channel<EngineEvent>,
) -> CmdResult<()> {
    state.subscribe(channel)
}
