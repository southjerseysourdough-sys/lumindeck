//! What to do when something goes badly wrong. The release build has no console to print to.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// A fault that comes back all the time must not fill the disk.
const MAX_BYTES: u64 = 512 * 1024;

/// Writes every panic to `crash.log` in this folder, besides what already happens with it.
pub fn log_to(folder: &Path, version: &str) {
    let path = folder.join("crash.log");
    let version = version.to_owned();
    let before = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("without a name");
        // There is nobody left to tell if this fails.
        let _ = append(&path, &format!("{version}, thread {name}: {panic}"));
        before(panic);
    }));
}

fn append(path: &PathBuf, what: &str) -> std::io::Result<()> {
    if let Some(folder) = path.parent() {
        std::fs::create_dir_all(folder)?;
    }
    let full = std::fs::metadata(path).is_ok_and(|file| file.len() > MAX_BYTES);
    let mut file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!full)
        .truncate(full)
        .open(path)?;
    let seconds = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |since| since.as_secs());
    writeln!(file, "{seconds} {what}\n")
}

/// Tells why the app cannot start. Without it, a double click would just do nothing.
pub fn tell(name: &str, why: &str) {
    rfd::MessageDialog::new()
        .set_level(rfd::MessageLevel::Error)
        .set_title(name)
        .set_description(format!("{name} could not start.\n\n{why}"))
        .show();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_log_grows_and_starts_again_when_it_is_full() {
        let folder = std::env::temp_dir().join(format!("lumindeck-crash-{}", std::process::id()));
        let path = folder.join("crash.log");
        append(&path, "one").unwrap();
        append(&path, "two").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.contains("one") && text.contains("two"), "{text}");

        std::fs::write(&path, vec![b'x'; MAX_BYTES as usize + 1]).unwrap();
        append(&path, "three").unwrap();
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(text.len() < 100 && text.contains("three"), "{text}");
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
