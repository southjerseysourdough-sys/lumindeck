//! Decoding and resampling against generated fixtures.

#![allow(clippy::unwrap_used, clippy::expect_used)] // test helpers may fail loudly

use std::path::PathBuf;
use std::sync::OnceLock;

use lumindeck_engine::{DecodeError, TrackBuffer, decode_file, hear_track};

fn fixtures() -> &'static PathBuf {
    static DIR: OnceLock<PathBuf> = OnceLock::new();
    DIR.get_or_init(|| {
        // Always the same place in the build folder: nothing can clean up after the last test.
        let dir = PathBuf::from(env!("CARGO_TARGET_TMPDIR")).join("decode");
        lumindeck_fixtures::generate_all(&dir).expect("generate fixtures");
        dir
    })
}

fn left(track: &TrackBuffer) -> Vec<f32> {
    let ready = track.frames_ready();
    (0..ready)
        .map(|i| track.frame(i as isize, ready)[0])
        .collect()
}

fn rms(x: &[f32]) -> f64 {
    (x.iter().map(|&s| f64::from(s) * f64::from(s)).sum::<f64>() / x.len() as f64).sqrt()
}

/// Frequency from rising zero crossings over the middle of the signal (skips edges).
fn frequency(x: &[f32], rate: u32) -> f64 {
    let body = &x[x.len() / 10..x.len() * 9 / 10];
    let crossings: Vec<usize> = body
        .windows(2)
        .enumerate()
        .filter(|(_, w)| w[0] < 0.0 && w[1] >= 0.0)
        .map(|(i, _)| i)
        .collect();
    let first = crossings[0];
    let last = crossings[crossings.len() - 1];
    (crossings.len() - 1) as f64 * f64::from(rate) / (last - first) as f64
}

#[test]
fn same_rate_decode_is_sample_exact() {
    let track = decode_file(&fixtures().join("sine_440hz_48000.wav"), 48_000).unwrap();
    assert!(track.is_complete());
    assert!(!track.has_failed());
    assert_eq!(track.frames_ready(), 480_000);
    let expected = lumindeck_fixtures::sine(440.0, 10.0, 48_000, 1, 0.5);
    let got = left(&track);
    let max_err = expected
        .iter()
        .zip(&got)
        .map(|(a, b)| (a - b).abs())
        .fold(0.0f32, f32::max);
    // 16-bit quantisation only.
    assert!(max_err < 1.0 / 16_000.0, "max error {max_err}");
}

#[test]
fn resampling_44100_to_48000_keeps_length_level_and_pitch() {
    let track = decode_file(&fixtures().join("sine_440hz_44100.wav"), 48_000).unwrap();
    assert!(track.is_complete());
    let frames = track.frames_ready();
    assert!((frames as i64 - 480_000).abs() <= 1, "frames {frames}");
    let x = left(&track);
    let level = rms(&x[4800..x.len() - 4800]);
    let expected = 0.5 / 2f64.sqrt();
    assert!((level - expected).abs() / expected < 0.01, "rms {level}");
    let f = frequency(&x, 48_000);
    assert!((f - 440.0).abs() < 0.2, "frequency {f}");
}

#[test]
fn resampling_96000_to_48000_works() {
    let track = decode_file(&fixtures().join("sine_1000hz_96000.wav"), 48_000).unwrap();
    let frames = track.frames_ready();
    assert!((frames as i64 - 240_000).abs() <= 1, "frames {frames}");
    let f = frequency(&left(&track), 48_000);
    assert!((f - 1000.0).abs() < 0.5, "frequency {f}");
}

#[test]
fn mono_files_play_on_both_sides() {
    let track = decode_file(&fixtures().join("sine_440hz_44100_mono.wav"), 44_100).unwrap();
    let ready = track.frames_ready();
    assert_eq!(ready, 220_500);
    for i in [100, 5_000, 200_000] {
        let [l, r] = track.frame(i, ready);
        assert_eq!(l, r);
    }
}

#[test]
fn missing_and_invalid_files_are_errors() {
    let missing = decode_file(&fixtures().join("does_not_exist.wav"), 48_000);
    assert!(matches!(missing, Err(DecodeError::Open { .. })));
    let junk = fixtures().join("junk.mp3");
    std::fs::write(&junk, b"this is not audio at all").unwrap();
    assert!(matches!(
        decode_file(&junk, 48_000),
        Err(DecodeError::UnsupportedFormat)
    ));
}

#[test]
fn a_track_that_is_only_heard_is_the_one_a_deck_would_play() {
    for (name, rate) in [
        ("sine_440hz_48000.wav", 48_000),
        ("sine_440hz_44100.wav", 44_100),
        ("sine_1000hz_96000.wav", 96_000),
    ] {
        let path = fixtures().join(name);
        let mut heard = Vec::new();
        let mut told = 0;
        let whole = hear_track(&path, |rate| {
            told = rate;
            |piece: &[f32]| heard.extend_from_slice(piece)
        });
        assert!(whole.unwrap());
        assert_eq!(told, rate);
        let track = decode_file(&path, rate).unwrap();
        let ready = track.frames_ready();
        let played: Vec<f32> = (0..ready as isize)
            .flat_map(|i| track.frame(i, ready))
            .collect();
        assert_eq!(heard, played);
    }
    assert!(hear_track(&fixtures().join("none.wav"), |_| |_: &[f32]| ()).is_err());
}
