//! Every supported format against the same generated signal. ffmpeg writes the files, because no
//! encoder for most of them has a licence this project accepts as a dependency. Without ffmpeg the
//! test is skipped on a developer machine and fails in CI.

#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)] // test helpers may fail loudly

use std::path::Path;
use std::process::Command;

use lumindeck_engine::{DecodeError, decode_file, hear_track, load_track};

const RATE: u32 = 44_100;
const FRAMES: usize = 88_200;
/// Silence before and after the tones, so a shift in time shows.
const EDGE: usize = 11_025;

/// 440 Hz left and a quieter 1 kHz right, with silence at both ends.
fn signal() -> Vec<f32> {
    let tone = |frame: usize, hz: f64, level: f64| {
        if !(EDGE..FRAMES - EDGE).contains(&frame) {
            return 0.0;
        }
        let t = (frame - EDGE) as f64 / f64::from(RATE);
        (level * (std::f64::consts::TAU * hz * t).sin()) as f32
    };
    (0..FRAMES)
        .flat_map(|i| [tone(i, 440.0, 0.5), tone(i, 1_000.0, 0.25)])
        .collect()
}

fn decoded(path: &Path) -> Vec<f32> {
    let track = decode_file(path, RATE).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    assert!(track.is_complete() && !track.has_failed());
    let ready = track.frames_ready();
    (0..ready)
        .flat_map(|i| track.frame(i as isize, ready))
        .collect()
}

/// Root mean square difference, sample by sample. A shift by one frame already gives 0.02.
fn difference(a: &[f32], b: &[f32]) -> f64 {
    let sum: f64 = a.iter().zip(b).map(|(a, b)| f64::from(a - b).powi(2)).sum();
    (sum / a.len() as f64).sqrt()
}

#[test]
fn every_format_keeps_length_timing_channels_and_level() {
    if Command::new("ffmpeg").arg("-version").output().is_err() {
        assert!(std::env::var_os("CI").is_none(), "CI needs ffmpeg");
        eprintln!("SKIPPED: ffmpeg is not installed");
        return;
    }
    let dir = std::env::temp_dir().join(format!("lumindeck-formats-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let wanted = signal();
    lumindeck_fixtures::write_wav(&dir.join("in.wav"), RATE, 2, &wanted).unwrap();
    // Lossless files may differ by the 16-bit rounding of the input only.
    let lossless = 1.0 / 32_000.0;
    let lossy = 0.005;
    let cases: &[(&str, &str, f64)] = &[
        ("s24.wav", "-c:a pcm_s24le", lossless),
        ("f32.wav", "-c:a pcm_f32le", lossless),
        ("s16.aiff", "-c:a pcm_s16be", lossless),
        ("s24.aif", "-c:a pcm_s24be", lossless),
        ("sowt.aifc", "-c:a pcm_s16le -f aiff", lossless),
        ("s16.flac", "-c:a flac", lossless),
        ("s24.flac", "-c:a flac -sample_fmt s32", lossless),
        ("alac.m4a", "-c:a alac", lossless),
        ("cbr.mp3", "-c:a libmp3lame -b:a 320k", lossy),
        ("vbr.mp3", "-c:a libmp3lame -q:a 0", lossy),
        ("aac.m4a", "-c:a aac -b:a 256k", lossy),
        ("aac.mp4", "-c:a aac -b:a 256k -movflags +faststart", lossy),
        ("vorbis.ogg", "-c:a libvorbis -q:a 8", lossy),
        ("vorbis.oga", "-c:a libvorbis -q:a 8", lossy),
    ];
    // One run writes every file: starting ffmpeg takes longer than encoding.
    let cover = "-map 0:a -map 1:v -c:v png -disposition:v:0 attached_pic";
    let mut args: Vec<String> = "-hide_banner -loglevel error -y -i in.wav -f lavfi -i"
        .split(' ')
        .chain(["color=red:s=600x600:r=1:d=1"])
        .map(Into::into)
        .collect();
    let mut write = |options: &str, name: &str| {
        args.extend(options.split(' ').map(Into::into));
        args.extend(["-metadata", "title=Test", name].map(Into::into));
    };
    for (name, codec, _) in cases {
        write(&format!("-map 0:a {codec}"), name);
    }
    write(&format!("{cover} -c:a libmp3lame -b:a 320k"), "cover.mp3");
    write(&format!("{cover} -c:a aac -b:a 256k"), "cover.m4a");
    write("-map 0:a -c:a aac -b:a 256k", "raw.aac");
    write("-map 0:a -c:a libopus", "opus.ogg");
    let run = Command::new("ffmpeg")
        .args(&args)
        .current_dir(&dir)
        .output()
        .unwrap();
    assert!(
        run.status.success(),
        "{}",
        String::from_utf8_lossy(&run.stderr)
    );

    for (name, _, limit) in cases {
        let got = decoded(&dir.join(name));
        assert_eq!(got.len(), wanted.len(), "{name}: length");
        let error = difference(&wanted, &got);
        assert!(error < *limit, "{name}: difference {error}");
    }

    // Cover art must not be taken for the audio or upset the padding.
    for name in ["cover.mp3", "cover.m4a"] {
        let got = decoded(&dir.join(name));
        assert_eq!(got.len(), wanted.len(), "{name}: length");
        let error = difference(&wanted, &got);
        assert!(error < lossy, "{name}: difference {error}");
    }

    // Raw AAC cannot state its padding: it plays with the encoder's run-in.
    let raw = decoded(&dir.join("raw.aac"));
    assert!((wanted.len()..wanted.len() + 5_000).contains(&raw.len()));
    assert!(difference(&wanted, &raw[2 * 1_024..]) < lossy);

    // What is not supported says so.
    let refused = load_track(&dir.join("opus.ogg"), RATE).unwrap_err();
    assert!(matches!(refused, DecodeError::UnsupportedCodec(_)));
    assert_eq!(refused.to_string(), "Opus audio is not supported");

    let names = cases.iter().map(|case| case.0);
    damaged_files_end(&dir, names.chain(["cover.mp3", "cover.m4a", "raw.aac"]));

    let _ = std::fs::remove_dir_all(&dir);
}

/// Damages each file in many ways. Whatever comes of it, reading has to end soon. A fault in a
/// decoder is fine here: the app catches those where it reads files. `DAMAGE_ROUNDS` sets how
/// often, for a longer search by hand.
fn damaged_files_end<'a>(dir: &Path, names: impl Iterator<Item = &'a str>) {
    let rounds = std::env::var("DAMAGE_ROUNDS").map_or(25, |n| n.parse().unwrap());
    let mut state = 0x9e37_79b9_7f4a_7c15_u64;
    let mut random = move |below: usize| {
        state ^= state << 13;
        state ^= state >> 7;
        state ^= state << 17;
        (state % below as u64) as usize
    };
    for name in names {
        let whole = std::fs::read(dir.join(name)).unwrap();
        for round in 0..rounds {
            let mut bytes = whole.clone();
            // The headers matter most: sizes and counts are in there.
            let reach = if round % 3 == 0 { bytes.len() } else { 512 };
            for _ in 0..=random(12) {
                let at = random(reach);
                bytes[at] = [0, 0xff, 0x7f, random(256) as u8][random(4)];
            }
            if round % 5 == 0 {
                bytes.truncate(random(whole.len()));
            }
            let path = dir.join(format!("damaged-{round}-{name}"));
            std::fs::write(&path, &bytes).unwrap();
            let (done, ended) = std::sync::mpsc::channel::<()>();
            let file = path.clone();
            std::thread::spawn(move || {
                // Dropped by a panic too, which also counts as an end.
                let _done = done;
                let _ = hear_track(&file, |_| |_: &[f32]| ());
            });
            let end = ended.recv_timeout(std::time::Duration::from_secs(20));
            assert_eq!(
                end,
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected),
                "{} is read without an end",
                path.display()
            );
            std::fs::remove_file(&path).unwrap();
        }
    }
}
