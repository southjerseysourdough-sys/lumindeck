//! Tauri commands: the only way the webview talks to the engine.

use std::os::windows::process::CommandExt;
use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;

use lumindeck_engine::mixer::PhonesOutput;
use lumindeck_engine::{
    EngineCommand, FX_UNITS, MAX_DECKS, MixerControl, OutputConfig, OutputDevice, RecordingFormat,
    load_track, output_devices,
};
use lumindeck_library::{HOT_CUES, HotCue, MAX_STARS, Tags};
use tauri::ipc::{Channel, Response};
use tauri::{AppHandle, Emitter, Manager, State};

use crate::ipc::{
    AnalysisDto, AppInfo, CrateDto, EngineEvent, HotCueDto, LibraryDto, LoadedTrackDto,
    MidiDeviceDto, OutputChange, PlayDto, ScanDto, ScanProgress, TrackFactsDto,
};
use crate::state::AppState;

type CmdResult<T> = Result<T, String>;

/// Decks shown in the UI this phase. The engine is sized for [`MAX_DECKS`].
pub const VISIBLE_DECKS: usize = 2;

fn check_deck(deck: usize) -> CmdResult<()> {
    if deck < VISIBLE_DECKS {
        Ok(())
    } else {
        Err(format!("Deck {} does not exist", deck.saturating_add(1)))
    }
}

#[tauri::command]
pub fn app_info(app: AppHandle, state: State<'_, AppState>) -> CmdResult<AppInfo> {
    let package = app.package_info();
    Ok(AppInfo {
        name: package.name.clone(),
        version: package.version.to_string(),
        output: state.output_state()?,
        deck_count: VISIBLE_DECKS.min(MAX_DECKS),
        library_error: state.library_error(),
        updates: crate::updates::enabled(app.config()),
    })
}

#[tauri::command]
pub async fn list_output_devices() -> CmdResult<Vec<OutputDevice>> {
    tauri::async_runtime::spawn_blocking(output_devices)
        .await
        .map_err(|e| format!("Listing the devices stopped unexpectedly: {e}"))?
        .map_err(|e| e.to_string())
}

/// Restarts audio on another output, keeping the decks and mixer as they are.
#[tauri::command]
pub async fn set_output(app: AppHandle, config: OutputConfig) -> CmdResult<OutputChange> {
    let (output, tracks, refusal) =
        tauri::async_runtime::spawn_blocking(move || app.state::<AppState>().set_output(config))
            .await
            .map_err(|e| format!("Switching stopped unexpectedly: {e}"))??;
    Ok(OutputChange {
        output,
        tracks,
        refusal,
    })
}

#[tauri::command]
pub async fn load_track_cmd(
    state: State<'_, AppState>,
    deck: usize,
    path: String,
) -> CmdResult<LoadedTrackDto> {
    check_deck(deck)?;
    let rate = state.engine()?.sample_rate();
    let path = PathBuf::from(path);
    let loaded = tauri::async_runtime::spawn_blocking(move || {
        load_track(&path, rate).map(|mut loaded| {
            let tags = Tags::read(&path);
            loaded.info.title = tags.title;
            loaded.info.artist = tags.artist;
            loaded
        })
    })
    .await
    .map_err(|e| format!("Loading stopped unexpectedly: {e}"))?
    .map_err(|e| e.to_string())?;
    // The worker finishes on its own; dropping its handle detaches it.
    state
        .load_deck(deck, loaded.buffer.clone(), loaded.info)
        .inspect_err(|_| loaded.buffer.cancel())
}

#[tauri::command]
pub fn unload_track(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.unload_deck(deck)
}

/// The DJ's folders and every track in them.
#[tauri::command(async)]
pub fn library(state: State<'_, AppState>) -> CmdResult<LibraryDto> {
    state.library_contents()
}

/// Adds a folder. `scan_library` then finds the tracks in it.
#[tauri::command(async)]
pub fn add_library_folder(state: State<'_, AppState>, path: PathBuf) -> CmdResult<()> {
    if !path.is_dir() {
        return Err("That folder does not exist".into());
    }
    state.add_folder(&path)
}

/// Takes a folder and its tracks out of the library. No file is touched.
#[tauri::command(async)]
pub fn remove_library_folder(state: State<'_, AppState>, path: PathBuf) -> CmdResult<()> {
    state.remove_folder(&path)
}

/// Gives a track 1 to 5 stars; 0 takes them away. The file is not changed.
#[tauri::command(async)]
pub fn rate_track(state: State<'_, AppState>, path: PathBuf, stars: u8) -> CmdResult<()> {
    if stars > MAX_STARS {
        return Err(format!("A track has at most {MAX_STARS} stars"));
    }
    let library = state.open_library_or_why()?;
    library.rate(&path, stars).map_err(|e| e.to_string())
}

/// The crates with what is in them.
#[tauri::command(async)]
pub fn crates(state: State<'_, AppState>) -> CmdResult<Vec<CrateDto>> {
    let library = state.open_library_or_why()?;
    let crates = library.crates().map_err(|e| e.to_string())?;
    Ok(crates.into_iter().map(Into::into).collect())
}

/// Makes a crate and gives its number.
#[tauri::command(async)]
pub fn add_crate(state: State<'_, AppState>, name: String) -> CmdResult<i64> {
    let library = state.open_library_or_why()?;
    library.add_crate(&name).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn rename_crate(state: State<'_, AppState>, id: i64, name: String) -> CmdResult<()> {
    let library = state.open_library_or_why()?;
    library.rename_crate(id, &name).map_err(|e| e.to_string())
}

/// Deletes a crate, not the tracks in it.
#[tauri::command(async)]
pub fn remove_crate(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    let library = state.open_library_or_why()?;
    library.remove_crate(id).map_err(|e| e.to_string())
}

/// Puts exactly these tracks into a crate, in this order.
#[tauri::command(async)]
pub fn fill_crate(state: State<'_, AppState>, id: i64, paths: Vec<String>) -> CmdResult<()> {
    let library = state.open_library_or_why()?;
    library.fill_crate(id, &paths).map_err(|e| e.to_string())
}

/// The latest tracks that were played, the last one first.
#[tauri::command(async)]
pub fn plays(state: State<'_, AppState>) -> CmdResult<Vec<PlayDto>> {
    let library = state.open_library_or_why()?;
    let plays = library.plays().map_err(|e| e.to_string())?;
    Ok(plays.into_iter().map(Into::into).collect())
}

/// Notes that a track is being played now.
#[tauri::command(async)]
pub fn add_play(
    state: State<'_, AppState>,
    path: PathBuf,
    title: String,
    artist: Option<String>,
) -> CmdResult<PlayDto> {
    let library = state.open_library_or_why()?;
    let play = library.add_play(&path, &title, artist.as_deref());
    play.map(Into::into).map_err(|e| e.to_string())
}

#[tauri::command(async)]
pub fn remove_play(state: State<'_, AppState>, id: i64) -> CmdResult<()> {
    let library = state.open_library_or_why()?;
    library.remove_play(id).map_err(|e| e.to_string())
}

/// Pauses the analysis of the library or carries on with it, and tells how far it is.
#[tauri::command(async)]
pub fn pause_analysis(state: State<'_, AppState>, paused: bool) -> CmdResult<AnalysisDto> {
    state.pause_analysis(paused)
}

/// Looks through all folders for new, changed and deleted tracks. Waits for a scan that is running.
#[tauri::command(async)]
pub fn scan_library(
    state: State<'_, AppState>,
    channel: Channel<ScanProgress>,
) -> CmdResult<ScanDto> {
    state.scan_library(|done, total| {
        // The page may be gone; the scan is still worth finishing.
        let _ = channel.send(ScanProgress { done, total });
    })
}

/// The waveform of the track on a deck, from bin `from` on, as raw bytes: one byte that is 1 when
/// nothing more will follow, then three per bin (low, mid, high). See `lumindeck_analysis`.
#[tauri::command(async)]
pub fn waveform(
    state: State<'_, AppState>,
    deck: usize,
    track_id: u64,
    from: usize,
) -> CmdResult<Response> {
    check_deck(deck)?;
    let bytes = state.analysis(deck, track_id)?.bytes(from)?;
    Ok(Response::new(bytes))
}

/// Tempo, beat grid and key of the track on a deck, or `None` while they are being worked out.
#[tauri::command(async)]
pub fn track_facts(
    state: State<'_, AppState>,
    deck: usize,
    track_id: u64,
) -> CmdResult<Option<TrackFactsDto>> {
    check_deck(deck)?;
    let analysis = state.analysis(deck, track_id)?;
    Ok(analysis.facts().map(Into::into))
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

/// The cue button goes down; [`cue_end`] when it comes up.
#[tauri::command]
pub fn cue(state: State<'_, AppState>, deck: usize, snap: bool) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Cue { deck, snap })
}

/// Jumps to a hot cue, or into the loop it is; [`cue_end`] when it is let go. With `snap` a playing
/// deck keeps its beat.
#[tauri::command]
pub fn hot_cue(
    state: State<'_, AppState>,
    deck: usize,
    cue: HotCueDto,
    snap: bool,
) -> CmdResult<()> {
    check_deck(deck)?;
    let cue = cue.checked()?;
    let rate = f64::from(state.engine()?.sample_rate());
    state.send(EngineCommand::HotCue {
        deck,
        frame: cue.seconds * rate,
        end: cue.end.map(|end| end * rate),
        snap,
    })
}

#[tauri::command]
pub fn cue_end(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::CueEnd { deck })
}

/// Repeats a stretch of track. A `roll` ends with [`end_roll`], where the track would be by then.
#[tauri::command]
pub fn set_loop(
    state: State<'_, AppState>,
    deck: usize,
    start: f64,
    end: f64,
    roll: bool,
) -> CmdResult<()> {
    check_deck(deck)?;
    if !start.is_finite() || !end.is_finite() || start < 0.0 || end <= start {
        return Err("Invalid loop".into());
    }
    let rate = f64::from(state.engine()?.sample_rate());
    let (start, end) = (start * rate, end * rate);
    state.send(if roll {
        EngineCommand::Roll { deck, start, end }
    } else {
        EngineCommand::SetLoop { deck, start, end }
    })
}

#[tauri::command]
pub fn end_roll(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::EndRoll { deck })
}

#[tauri::command]
pub fn exit_loop(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::ExitLoop { deck })
}

/// Goes back to the last loop.
#[tauri::command]
pub fn reloop(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Reloop { deck })
}

/// The sync switch: follow the tempo and beat of the leading deck.
#[tauri::command]
pub fn sync(state: State<'_, AppState>, deck: usize, on: bool) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Sync { deck, on })
}

/// Runs the motor backwards, or forwards again.
#[tauri::command]
pub fn reverse(state: State<'_, AppState>, deck: usize, on: bool) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Reverse { deck, on })
}

/// Lets the record slow to a stop, or picks it up while it still does.
#[tauri::command]
pub fn brake(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Brake { deck })
}

/// How long the motors take to start and to brake a record, in seconds. Works without a running
/// engine: the next one starts with it.
#[tauri::command]
pub fn set_motor(state: State<'_, AppState>, start: f64, brake: f64) -> CmdResult<()> {
    if !(start.is_finite() && brake.is_finite()) {
        return Err("Invalid motor time".into());
    }
    state.set_motor(start, brake)
}

/// Throws the record backwards and lets it run out, or picks it up while it still does.
#[tauri::command]
pub fn spinback(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::Spinback { deck })
}

/// Moves the playhead by some seconds without losing the beat.
#[tauri::command]
pub fn beat_jump(state: State<'_, AppState>, deck: usize, seconds: f64) -> CmdResult<()> {
    check_deck(deck)?;
    if !seconds.is_finite() {
        return Err("Invalid jump".into());
    }
    let frames = seconds * f64::from(state.engine()?.sample_rate());
    state.send(EngineCommand::Jump { deck, frames })
}

/// The hot cues of the track on a deck, `None` where there is none.
#[tauri::command(async)]
pub fn hot_cues(
    state: State<'_, AppState>,
    deck: usize,
    track_id: u64,
) -> CmdResult<Vec<Option<HotCueDto>>> {
    check_deck(deck)?;
    let cues = state.hot_cues(deck, track_id)?;
    Ok(cues.into_iter().map(|c| c.map(HotCueDto::from)).collect())
}

/// Remembers a hot cue with the track on a deck; `None` forgets it.
#[tauri::command(async)]
pub fn save_hot_cue(
    state: State<'_, AppState>,
    deck: usize,
    track_id: u64,
    slot: usize,
    cue: Option<HotCueDto>,
) -> CmdResult<()> {
    check_deck(deck)?;
    if slot >= HOT_CUES {
        return Err("Invalid hot cue".into());
    }
    let cue: Option<HotCue> = cue.map(HotCueDto::checked).transpose()?;
    state.save_hot_cue(deck, track_id, slot, cue)
}

/// Motor speed ratio from the pitch fader and 33/45 switch; the engine clamps it.
#[tauri::command]
pub fn set_pitch(state: State<'_, AppState>, deck: usize, ratio: f64) -> CmdResult<()> {
    check_deck(deck)?;
    if !ratio.is_finite() {
        return Err("Invalid pitch".into());
    }
    state.send(EngineCommand::SetPitch { deck, ratio })
}

/// Nudges a deck while a key or the wheel is held: `ratio` multiplies the pitch, 1.0 ends it.
#[tauri::command]
pub fn bend(state: State<'_, AppState>, deck: usize, ratio: f64) -> CmdResult<()> {
    check_deck(deck)?;
    if !ratio.is_finite() {
        return Err("Invalid pitch bend".into());
    }
    state.send(EngineCommand::Bend { deck, ratio })
}

/// Keeps the key when the tempo changes.
#[tauri::command]
pub fn set_key_lock(state: State<'_, AppState>, deck: usize, on: bool) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::KeyLock { deck, on })
}

/// Moves the key by whole semitones; the engine clamps it to an octave either way.
#[tauri::command]
pub fn set_key_shift(state: State<'_, AppState>, deck: usize, semitones: i32) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::KeyShift { deck, semitones })
}

#[tauri::command]
pub fn scratch_grab(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::ScratchGrab { deck })
}

/// Moves a grabbed record by `seconds` of audio (negative = backwards).
#[tauri::command]
pub fn scratch_move(state: State<'_, AppState>, deck: usize, seconds: f64) -> CmdResult<()> {
    check_deck(deck)?;
    if !seconds.is_finite() {
        return Err("Invalid scratch movement".into());
    }
    let rate = f64::from(state.engine()?.sample_rate());
    state.send(EngineCommand::ScratchMove {
        deck,
        frames: seconds * rate,
    })
}

/// Moves the record by hand to `seconds` of audio from where it was taken (negative = backwards),
/// and holds it there. 0 goes back and lets go. `time` is how long a full stroke takes, in seconds.
#[tauri::command]
pub fn scratch_stroke(
    state: State<'_, AppState>,
    deck: usize,
    seconds: f64,
    time: f64,
) -> CmdResult<()> {
    check_deck(deck)?;
    if !seconds.is_finite() || !time.is_finite() {
        return Err("Invalid scratch stroke".into());
    }
    let rate = f64::from(state.engine()?.sample_rate());
    state.send(EngineCommand::ScratchStroke {
        deck,
        reach: seconds * rate,
        frames: time * rate,
    })
}

#[tauri::command]
pub fn scratch_release(state: State<'_, AppState>, deck: usize) -> CmdResult<()> {
    check_deck(deck)?;
    state.send(EngineCommand::ScratchRelease { deck })
}

#[tauri::command]
pub fn set_mixer(state: State<'_, AppState>, change: MixerControl) -> CmdResult<()> {
    if let Some(deck) = change.deck() {
        check_deck(deck)?;
    }
    if change.fx_unit().is_some_and(|unit| unit >= FX_UNITS) {
        return Err("No such effect unit".into());
    }
    let wants_34 = matches!(
        change,
        MixerControl::PhonesOutput {
            output: PhonesOutput::Outputs34
        }
    );
    if wants_34 && state.engine()?.info().channels < 4 {
        return Err("This device has no outputs 3 and 4".into());
    }
    state.send(EngineCommand::Mixer(change))
}

/// The MIDI controllers that are connected. The `midi-devices` event tells when that changes.
#[tauri::command]
pub fn midi_devices(state: State<'_, AppState>) -> Vec<MidiDeviceDto> {
    state.midi.devices().into_iter().map(Into::into).collect()
}

#[tauri::command(async)]
pub fn save_mapping(path: PathBuf, mapping: serde_json::Value) -> CmdResult<()> {
    crate::mapping::save(&path, &mapping)
}

#[tauri::command(async)]
pub fn read_mapping(path: PathBuf) -> CmdResult<serde_json::Value> {
    crate::mapping::read(&path)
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

/// Where recordings go: a folder of their own in the user's music.
pub fn recordings(app: &AppHandle) -> Option<PathBuf> {
    let music = app.path().audio_dir().ok()?;
    Some(music.join(format!("{} recordings", app.package_info().name)))
}

/// Records the master. `name` is what the file is called, without its folder and ending. The page
/// hears of the end by the event `recording-ended`.
#[tauri::command(async)]
pub fn start_recording(
    app: AppHandle,
    state: State<'_, AppState>,
    name: String,
    format: RecordingFormat,
) -> CmdResult<()> {
    let plain = |c: char| c.is_alphanumeric() || " .-_()".contains(c);
    if name.trim_matches(['.', ' ']).is_empty() || !name.chars().all(plain) {
        return Err("That name cannot be used for a file".into());
    }
    let folder = recordings(&app).ok_or("Windows did not say where your music is")?;
    let page = app.clone();
    state.start_recording(&folder.join(name), format, move |recorded| {
        let _ = page.emit("recording-ended", recorded);
    })
}

#[tauri::command(async)]
pub fn stop_recording(state: State<'_, AppState>) {
    state.stop_recording();
}

/// Shows a recording in Explorer.
#[tauri::command(async)]
pub fn show_recording(app: AppHandle, path: PathBuf) -> CmdResult<()> {
    // Only what is there and was made here, so that nothing else can be passed on to Explorer.
    let folder = recordings(&app).ok_or("Windows did not say where your music is")?;
    if path.parent() != Some(&folder) || !path.is_file() {
        return Err("That recording is not there any more".into());
    }
    select_in_explorer(&path)
}

fn select_in_explorer(path: &Path) -> CmdResult<()> {
    std::process::Command::new("explorer.exe")
        .raw_arg(format!("/select,\"{}\"", path.display()))
        .spawn()
        .map(drop)
        .map_err(|e| e.to_string())
}

/// Shows the licenses of the open source software in the app, which are installed next to it.
#[tauri::command(async)]
pub fn show_licenses(app: AppHandle) -> CmdResult<()> {
    let folder = app.path().resource_dir().map_err(|e| e.to_string())?;
    let path = folder.join("Third party licenses.txt");
    if !path.is_file() {
        return Err(
            "The file with the licenses is missing. Installing again brings it back".into(),
        );
    }
    // Windows adds this in front of some paths, and Explorer does not know it.
    let plain = path.to_string_lossy().replace(r"\\?\", "");
    select_in_explorer(Path::new(&plain))
}

/// Closes the app, after the page asked whether to.
#[tauri::command]
pub fn quit(app: AppHandle) {
    app.exit(0);
}

/// The answer was no, so the next try to close asks again.
#[tauri::command]
pub fn stay_open(state: State<'_, AppState>) {
    state.asked_to_close.store(false, Ordering::Relaxed);
}
