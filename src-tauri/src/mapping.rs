//! MIDI mappings as files, to keep them or to give them to somebody else.

use std::fs;
use std::path::Path;

/// What the files end in.
pub const ENDING: &str = "lumindeck-midi";
/// A mapping has a few kilobytes. Anything this large is something else.
const MOST: u64 = 1024 * 1024;

fn check_name(path: &Path) -> Result<(), String> {
    let ending = path.extension().and_then(|ending| ending.to_str());
    if ending.is_some_and(|ending| ending.eq_ignore_ascii_case(ENDING)) {
        Ok(())
    } else {
        Err(format!("A mapping is a file that ends in .{ENDING}"))
    }
}

/// Writes a mapping. The page can write nothing else with this than JSON under this ending.
pub fn save(path: &Path, mapping: &serde_json::Value) -> Result<(), String> {
    check_name(path)?;
    let text = serde_json::to_string_pretty(mapping).map_err(|e| e.to_string())?;
    fs::write(path, text + "\n").map_err(|e| e.to_string())
}

pub fn read(path: &Path) -> Result<serde_json::Value, String> {
    check_name(path)?;
    let size = fs::metadata(path).map_err(|e| e.to_string())?.len();
    if size > MOST {
        return Err("That file is too large to be a mapping".into());
    }
    let text = fs::read_to_string(path).map_err(|e| e.to_string())?;
    serde_json::from_str(&text).map_err(|_| "That file is not a mapping".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_saved_mapping_comes_back() {
        let folder = std::env::temp_dir().join(format!("lumindeck-mapping-{}", std::process::id()));
        fs::create_dir_all(&folder).unwrap();
        let path = folder.join("Pad.lumindeck-midi");
        let mapping = serde_json::json!({ "device": "Pad", "mapping": { "note:1:36": {} } });
        save(&path, &mapping).unwrap();
        assert_eq!(read(&path).unwrap(), mapping);

        fs::write(&path, "no JSON").unwrap();
        assert!(read(&path).unwrap_err().contains("not a mapping"));
        for name in ["settings.json", "Pad", "run.lumindeck-midi.exe"] {
            let other = folder.join(name);
            assert!(save(&other, &mapping).is_err(), "{name}");
            assert!(!other.exists(), "{name}");
            assert!(read(&other).is_err(), "{name}");
        }
        fs::remove_dir_all(&folder).unwrap();
    }
}
