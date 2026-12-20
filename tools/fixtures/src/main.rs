//! Generates Lumindeck's test audio.
//!
//! Usage: `cargo run -p lumindeck-fixtures [-- <output dir>]` (default `fixtures/audio`).

use std::path::PathBuf;
use std::process::ExitCode;

fn main() -> ExitCode {
    let dir = std::env::args_os()
        .nth(1)
        .map_or_else(lumindeck_fixtures::default_dir, PathBuf::from);
    match lumindeck_fixtures::generate_all(&dir) {
        Ok(manifest) => {
            println!("Wrote {} fixtures to {}", manifest.len(), dir.display());
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("Fixture generation failed: {e}");
            ExitCode::FAILURE
        }
    }
}
