//! Settings kept between sessions, as JSON in the app's config folder.

use std::io::ErrorKind;
use std::path::Path;

use lumindeck_engine::OutputConfig;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Settings {
    pub output: OutputConfig,
}

impl Settings {
    /// Reads the file. A missing file means defaults; an unreadable one is an error to report.
    pub fn load(path: &Path) -> Result<Self, String> {
        match std::fs::read(path) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(|e| e.to_string()),
            Err(e) if e.kind() == ErrorKind::NotFound => Ok(Self::default()),
            Err(e) => Err(e.to_string()),
        }
    }

    /// Writes a new file and moves it into place, so a crash never leaves half a file.
    pub fn save(&self, path: &Path) -> Result<(), String> {
        let write = || -> std::io::Result<()> {
            if let Some(folder) = path.parent() {
                std::fs::create_dir_all(folder)?;
            }
            let partial = path.with_extension("json.partial");
            std::fs::write(&partial, serde_json::to_vec_pretty(self)?)?;
            std::fs::rename(&partial, path)
        };
        write().map_err(|e| e.to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumindeck_engine::OutputMode;

    #[test]
    fn settings_survive_a_round_trip_and_bad_files_are_reported() {
        let folder =
            std::env::temp_dir().join(format!("lumindeck-settings-{}", std::process::id()));
        let path = folder.join("settings.json");
        assert_eq!(Settings::load(&path), Ok(Settings::default()));

        let settings = Settings {
            output: OutputConfig {
                device: Some("{0.0.0.00000000}.{abc}".into()),
                mode: OutputMode::Exclusive,
                buffer_ms: 3,
            },
        };
        settings.save(&path).unwrap();
        settings.save(&path).unwrap();
        assert_eq!(Settings::load(&path), Ok(settings));

        // Fields added later fall back to their defaults.
        std::fs::write(&path, r#"{ "output": { "mode": "exclusive" } }"#).unwrap();
        let partial = Settings::load(&path).unwrap();
        assert_eq!(partial.output.buffer_ms, OutputConfig::default().buffer_ms);

        std::fs::write(&path, "not json").unwrap();
        assert!(Settings::load(&path).is_err());
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
