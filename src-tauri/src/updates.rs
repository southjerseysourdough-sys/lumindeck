//! Updates from inside the app. Off until `plugins.updater.pubkey` in `tauri.conf.json` holds the
//! owner's public key: without one nothing is asked of any server, and the page shows nothing of
//! it. How to turn it on is in `docs/RELEASING.md`.

use tauri::{AppHandle, Config, Manager, State};
use tauri_plugin_updater::UpdaterExt;

use crate::state::AppState;

/// Whether this build can check who made an update.
pub fn enabled(config: &Config) -> bool {
    config
        .plugins
        .0
        .get("updater")
        .and_then(|updater| updater.get("pubkey"))
        .and_then(|key| key.as_str())
        .is_some_and(|key| !key.trim().is_empty())
}

pub fn start(app: &AppHandle) -> tauri::Result<()> {
    if enabled(app.config()) {
        app.plugin(tauri_plugin_updater::Builder::new().build())?;
    }
    Ok(())
}

async fn newer(app: &AppHandle) -> Result<Option<tauri_plugin_updater::Update>, String> {
    if !enabled(app.config()) {
        return Err("Updates are not set up in this version".into());
    }
    let updater = app.updater().map_err(|e| e.to_string())?;
    updater.check().await.map_err(|e| e.to_string())
}

/// The version that can be installed, if there is a newer one.
#[tauri::command]
pub async fn find_update(app: AppHandle) -> Result<Option<String>, String> {
    Ok(newer(&app).await?.map(|update| update.version))
}

/// Installs the newer version. The app closes for it and starts again.
#[tauri::command]
pub async fn install_update(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    let update = newer(&app).await?.ok_or("There is no newer version")?;
    let file = update
        .download(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // Asked only now: the download takes a while, and the music may have started since.
    if state.busy() {
        return Err("Stop the decks and the recording first".into());
    }
    app.state::<AppState>().stop_recording();
    update.install(file).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn config(updater: &str) -> Config {
        serde_json::from_str(&format!(
            r#"{{"identifier":"a.b.c","plugins":{{"updater":{updater}}}}}"#
        ))
        .unwrap()
    }

    #[test]
    fn needs_a_key() {
        assert!(!enabled(&Config::default()));
        assert!(!enabled(&config(r#"{"pubkey":" "}"#)));
        assert!(enabled(&config(r#"{"pubkey":"abc"}"#)));
    }

    #[test]
    fn the_app_asks_nobody_while_there_is_no_key() {
        let ours: Config = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert!(ours.plugins.0.contains_key("updater"));
        assert!(!enabled(&ours));
    }
}
