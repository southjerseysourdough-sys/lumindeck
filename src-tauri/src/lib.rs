//! Lumindeck app shell: wires the engine to the webview.

mod analysis;
mod commands;
mod covers;
mod ipc;
mod mapping;
mod queue;
mod settings;
mod state;

use tauri::{Emitter, Manager, RunEvent};

pub fn run() {
    let covers = covers::Covers::default();
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::default())
        .register_asynchronous_uri_scheme_protocol(
            covers::SCHEME,
            move |context, request, responder| covers.answer(&context, &request, responder),
        )
        .setup(|app| {
            // Not the roaming folder: this grows, and belongs to the files on this computer.
            let local = app.path().app_local_data_dir().ok();
            let state = app.state::<state::AppState>();
            state.open_library(local.map(|folder| folder.join("library.db")));
            let handle = app.handle().clone();
            state.watch_library(move || {
                // Without a page there is nobody to tell: it looks for itself when it starts.
                let _ = handle.emit("library-changed", ());
            });
            let handle = app.handle().clone();
            state.analyse_library(Box::new(move |progress| {
                let _ = handle.emit("library-analysis", progress);
            }));
            let (devices, messages) = (app.handle().clone(), app.handle().clone());
            let midi = state.midi.start(
                move |now| {
                    let now: Vec<ipc::MidiDeviceDto> = now.into_iter().map(Into::into).collect();
                    let _ = devices.emit("midi-devices", now);
                },
                move |batch| {
                    let batch: Vec<ipc::MidiMessageDto> =
                        batch.into_iter().map(Into::into).collect();
                    let _ = messages.emit("midi", batch);
                },
            );
            if let Err(e) = midi {
                eprintln!("MIDI: {e}");
            }
            if let Some(folder) = commands::recordings(app.handle()) {
                // Before there can be a new one.
                lumindeck_engine::recording::rescue(&folder);
            }
            let settings = app.path().app_config_dir().ok();
            state.start(settings.map(|folder| folder.join("settings.json")))?;
            // The window title comes from the product name, the one place the name is set.
            let name = app.package_info().name.clone();
            if let Some(window) = app.get_webview_window("main") {
                window.set_title(&name)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::list_output_devices,
            commands::set_output,
            commands::load_track_cmd,
            commands::unload_track,
            commands::library,
            commands::add_library_folder,
            commands::remove_library_folder,
            commands::scan_library,
            commands::rate_track,
            commands::crates,
            commands::add_crate,
            commands::rename_crate,
            commands::remove_crate,
            commands::fill_crate,
            commands::plays,
            commands::add_play,
            commands::remove_play,
            commands::pause_analysis,
            commands::waveform,
            commands::track_facts,
            commands::play,
            commands::pause,
            commands::seek,
            commands::cue,
            commands::hot_cue,
            commands::cue_end,
            commands::set_loop,
            commands::end_roll,
            commands::exit_loop,
            commands::reloop,
            commands::beat_jump,
            commands::sync,
            commands::reverse,
            commands::brake,
            commands::spinback,
            commands::set_motor,
            commands::hot_cues,
            commands::save_hot_cue,
            commands::set_pitch,
            commands::bend,
            commands::set_key_lock,
            commands::set_key_shift,
            commands::scratch_grab,
            commands::scratch_move,
            commands::scratch_release,
            commands::set_mixer,
            commands::midi_devices,
            commands::save_mapping,
            commands::read_mapping,
            commands::reset_stats,
            commands::subscribe_engine,
            commands::start_recording,
            commands::stop_recording,
            commands::show_recording,
        ])
        .build(tauri::generate_context!())
        .map(|app| {
            app.run(|app, event| {
                if let RunEvent::Exit = event {
                    // Nothing after this gets to complete the file.
                    app.state::<state::AppState>().stop_recording();
                }
            });
        });
    if let Err(e) = result {
        eprintln!("Lumindeck failed to start: {e}");
        std::process::exit(1);
    }
}
