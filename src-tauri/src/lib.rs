//! Lumindeck app shell: wires the engine to the webview.

mod commands;
mod ipc;
mod state;

use tauri::Manager;

pub fn run() {
    let result = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state::AppState::new())
        .setup(|app| {
            // The window title comes from the product name, the one place the name is set.
            let name = app.package_info().name.clone();
            if let Some(window) = app.get_webview_window("main") {
                window.set_title(&name)?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_info,
            commands::load_track_cmd,
            commands::unload_track,
            commands::play,
            commands::pause,
            commands::seek,
            commands::set_pitch,
            commands::scratch_grab,
            commands::scratch_move,
            commands::scratch_release,
            commands::set_mixer,
            commands::reset_stats,
            commands::subscribe_engine,
        ])
        .run(tauri::generate_context!());
    if let Err(e) = result {
        eprintln!("Lumindeck failed to start: {e}");
        std::process::exit(1);
    }
}
