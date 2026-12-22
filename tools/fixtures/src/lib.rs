//! Synthetic test audio with known properties: sine tones, click tracks at known tempos and
//! chord progressions in known keys. Nothing here is copyrighted; everything is generated.

use std::f64::consts::TAU;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

use serde::Serialize;

/// One generated file and the ground truth tests can check against.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Fixture {
    pub file: String,
    pub kind: &'static str,
    pub sample_rate: u32,
    pub channels: u16,
    pub seconds: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub frequency_hz: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bpm: Option<f64>,
    /// Key in standard notation, for example "C major" or "F# minor".
    #[serde(skip_serializing_if = "Option::is_none")]
    pub key: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub camelot: Option<&'static str>,
}

/// Writes 16-bit PCM WAV. Samples are interleaved, in [-1, 1].
pub fn write_wav(path: &Path, sample_rate: u32, channels: u16, samples: &[f32]) -> io::Result<()> {
    let spec = hound::WavSpec {
        channels,
        sample_rate,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut writer = hound::WavWriter::create(path, spec).map_err(io::Error::other)?;
    for &s in samples {
        let v = (s.clamp(-1.0, 1.0) * f32::from(i16::MAX)).round() as i16;
        writer.write_sample(v).map_err(io::Error::other)?;
    }
    writer.finalize().map_err(io::Error::other)
}

/// A sine wave at `freq` Hz, `amplitude` peak, interleaved over `channels`.
pub fn sine(freq: f64, seconds: f64, sample_rate: u32, channels: u16, amplitude: f64) -> Vec<f32> {
    let frames = (seconds * f64::from(sample_rate)).round() as usize;
    let mut out = Vec::with_capacity(frames * usize::from(channels));
    for i in 0..frames {
        let v = (TAU * freq * i as f64 / f64::from(sample_rate)).sin() * amplitude;
        for _ in 0..channels {
            out.push(v as f32);
        }
    }
    out
}

/// Stereo click track: a short decaying 1 kHz burst on every beat, 2 kHz and louder on beat 1
/// of each bar of four. The first click starts at frame 0.
pub fn click_track(bpm: f64, seconds: f64, sample_rate: u32) -> Vec<f32> {
    let rate = f64::from(sample_rate);
    let frames = (seconds * rate).round() as usize;
    let beat_frames = 60.0 / bpm * rate;
    let click_len = (0.015 * rate) as usize;
    let mut out = vec![0.0f32; frames * 2];
    let mut beat = 0usize;
    loop {
        let start = (beat as f64 * beat_frames).round() as usize;
        if start >= frames {
            break;
        }
        let (freq, gain) = if beat.is_multiple_of(4) {
            (2000.0, 0.9)
        } else {
            (1000.0, 0.6)
        };
        for n in 0..click_len.min(frames - start) {
            let t = n as f64 / rate;
            let env = (-t * 400.0).exp();
            let v = ((TAU * freq * t).sin() * env * gain) as f32;
            let at = (start + n) * 2;
            out[at] = v;
            out[at + 1] = v;
        }
        beat += 1;
    }
    out
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Style {
    /// Kick on every beat, hats between them.
    House,
    /// Broken beat: the kick is on beat one and just before beat four.
    DrumAndBass,
    /// Swung hats and a syncopated kick.
    HipHop,
}

/// Mono drums, bass and chords in bars of four, with a break without kick every 32 bars. Beat one
/// of the first bar is at `start` seconds; chord and bass change on every bar.
pub fn groove(style: Style, bpm: f64, start: f64, seconds: f64, sample_rate: u32) -> Vec<f32> {
    let rate = f64::from(sample_rate);
    let mut out = vec![0.0f32; (seconds * rate) as usize];
    let mut add = |at: f64, length: f64, sound: &mut dyn FnMut(f64) -> f64| {
        let from = (at * rate).round() as usize;
        for (i, slot) in out
            .iter_mut()
            .skip(from)
            .take((length * rate) as usize)
            .enumerate()
        {
            *slot += sound(i as f64 / rate) as f32;
        }
    };
    let mut seed = 77u64;
    let mut noise = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        seed as f64 / u64::MAX as f64 * 2.0 - 1.0
    };
    let (kicks, hats): (&[f64], &[f64]) = match style {
        Style::House => (&[0.0, 1.0, 2.0, 3.0], &[0.5, 1.5, 2.5, 3.5]),
        Style::DrumAndBass => (&[0.0, 2.5], &[0.0, 0.5, 1.0, 1.5, 2.0, 2.5, 3.0, 3.5]),
        Style::HipHop => (
            &[0.0, 0.75, 2.5],
            &[0.0, 0.58, 1.0, 1.58, 2.0, 2.58, 3.0, 3.58],
        ),
    };
    let beat = 60.0 / bpm;
    let bars = ((seconds - start) / (4.0 * beat)).ceil() as usize;
    for bar in 0..bars {
        let at = |beats: f64| start + (bar as f64 * 4.0 + beats) * beat;
        if !(24..28).contains(&(bar % 32)) {
            for &kick in kicks {
                add(at(kick), 0.25, &mut |t| {
                    let sweep = 50.0 * t + 4.0 * (1.0 - (-t * 40.0).exp());
                    0.7 * (-t * 12.0).exp() * (TAU * sweep).sin()
                });
            }
        }
        for snare in [1.0, 3.0] {
            add(at(snare), 0.15, &mut |t| {
                0.35 * (-t * 25.0).exp() * (noise() + (TAU * 190.0 * t).sin())
            });
        }
        for &hat in hats {
            add(at(hat), 0.05, &mut |t| 0.12 * (-t * 70.0).exp() * noise());
        }
        let root = [55.0, 55.0, 65.4, 49.0][bar % 4];
        for eighth in [0.5, 1.5, 2.5, 3.5] {
            add(at(eighth), 0.4 * beat, &mut |t| {
                0.25 * (TAU * root * t).sin() * (1.0 - (-t * 200.0).exp()) * (-t * 4.0).exp()
            });
        }
        add(at(0.0), 4.0 * beat, &mut |t| {
            let chord: f64 = [4.0, 4.8, 6.0]
                .iter()
                .map(|m| (TAU * root * m * t).sin())
                .sum();
            0.05 * (-t * 0.7).exp() * chord
        });
    }
    out
}

/// MIDI note number to frequency (A4 = 69 = 440 Hz).
pub fn midi_to_hz(note: i32) -> f64 {
    440.0 * 2f64.powf(f64::from(note - 69) / 12.0)
}

/// Stereo chord progression. Each chord is a list of MIDI notes, held for `chord_seconds`,
/// voiced with a few decaying harmonics and a short fade at each end to avoid clicks.
pub fn progression(chords: &[&[i32]], chord_seconds: f64, sample_rate: u32) -> Vec<f32> {
    let rate = f64::from(sample_rate);
    let chord_frames = (chord_seconds * rate).round() as usize;
    let fade = (0.01 * rate) as usize;
    let mut out = Vec::with_capacity(chords.len() * chord_frames * 2);
    for chord in chords {
        let norm = 0.25 / chord.len().max(1) as f64;
        for n in 0..chord_frames {
            let t = n as f64 / rate;
            let mut v = 0.0;
            for &note in *chord {
                let f = midi_to_hz(note);
                for h in 1..=4 {
                    v += (TAU * f * f64::from(h) * t).sin() / f64::from(h * h);
                }
            }
            let edge = n.min(chord_frames - 1 - n);
            let env = if edge < fade {
                edge as f64 / fade as f64
            } else {
                1.0
            };
            let s = (v * norm * env) as f32;
            out.push(s);
            out.push(s);
        }
    }
    out
}

struct KeySpec {
    name: &'static str,
    camelot: &'static str,
    file: &'static str,
    /// Tonic as a MIDI note in octave 4.
    tonic: i32,
    minor: bool,
}

const KEYS: &[KeySpec] = &[
    KeySpec {
        name: "C major",
        camelot: "8B",
        file: "key_c_major.wav",
        tonic: 60,
        minor: false,
    },
    KeySpec {
        name: "G major",
        camelot: "9B",
        file: "key_g_major.wav",
        tonic: 67,
        minor: false,
    },
    KeySpec {
        name: "Eb major",
        camelot: "5B",
        file: "key_eb_major.wav",
        tonic: 63,
        minor: false,
    },
    KeySpec {
        name: "A minor",
        camelot: "8A",
        file: "key_a_minor.wav",
        tonic: 57,
        minor: true,
    },
    KeySpec {
        name: "F# minor",
        camelot: "11A",
        file: "key_fs_minor.wav",
        tonic: 54,
        minor: true,
    },
    KeySpec {
        name: "D minor",
        camelot: "7A",
        file: "key_d_minor.wav",
        tonic: 62,
        minor: true,
    },
];

/// I-IV-V-I (major) or i-iv-v-i (minor) triads with the root doubled an octave below.
fn cadence(tonic: i32, minor: bool) -> Vec<Vec<i32>> {
    let third = if minor { 3 } else { 4 };
    [0, 5, 7, 0]
        .iter()
        .map(|&degree| {
            let root = tonic + degree;
            vec![root - 12, root, root + third, root + 7]
        })
        .collect()
}

pub const CLICK_BPMS: &[f64] = &[90.0, 120.0, 128.0, 174.0];

/// Generates every fixture into `dir` and writes `manifest.json`. Returns the manifest.
pub fn generate_all(dir: &Path) -> io::Result<Vec<Fixture>> {
    fs::create_dir_all(dir)?;
    let mut manifest = Vec::new();

    for (freq, rate, seconds) in [
        (440.0, 44_100, 10.0),
        (440.0, 48_000, 10.0),
        (1000.0, 96_000, 5.0),
    ] {
        let file = format!("sine_{freq:.0}hz_{rate}.wav");
        write_wav(
            &dir.join(&file),
            rate,
            2,
            &sine(freq, seconds, rate, 2, 0.5),
        )?;
        manifest.push(Fixture {
            file,
            kind: "sine",
            sample_rate: rate,
            channels: 2,
            seconds,
            frequency_hz: Some(freq),
            bpm: None,
            key: None,
            camelot: None,
        });
    }
    let mono = "sine_440hz_44100_mono.wav".to_string();
    write_wav(
        &dir.join(&mono),
        44_100,
        1,
        &sine(440.0, 5.0, 44_100, 1, 0.5),
    )?;
    manifest.push(Fixture {
        file: mono,
        kind: "sine",
        sample_rate: 44_100,
        channels: 1,
        seconds: 5.0,
        frequency_hz: Some(440.0),
        bpm: None,
        key: None,
        camelot: None,
    });

    for &bpm in CLICK_BPMS {
        let file = format!("click_{bpm:.0}bpm.wav");
        write_wav(&dir.join(&file), 44_100, 2, &click_track(bpm, 30.0, 44_100))?;
        manifest.push(Fixture {
            file,
            kind: "click",
            sample_rate: 44_100,
            channels: 2,
            seconds: 30.0,
            frequency_hz: None,
            bpm: Some(bpm),
            key: None,
            camelot: None,
        });
    }

    for key in KEYS {
        let chords = cadence(key.tonic, key.minor);
        let refs: Vec<&[i32]> = chords.iter().map(Vec::as_slice).collect();
        // Two passes of the cadence, 2 s per chord.
        let mut audio = progression(&refs, 2.0, 44_100);
        audio.extend_from_within(..);
        write_wav(&dir.join(key.file), 44_100, 2, &audio)?;
        manifest.push(Fixture {
            file: key.file.to_string(),
            kind: "key",
            sample_rate: 44_100,
            channels: 2,
            seconds: 16.0,
            frequency_hz: None,
            bpm: None,
            key: Some(key.name),
            camelot: Some(key.camelot),
        });
    }

    let json = serde_json::to_string_pretty(&manifest).map_err(io::Error::other)?;
    fs::write(dir.join("manifest.json"), json)?;
    Ok(manifest)
}

/// Default output folder: `fixtures/audio` at the repository root.
pub fn default_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../fixtures/audio")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn click_track_has_one_click_per_beat() {
        let rate = 44_100;
        let audio = click_track(120.0, 4.0, rate);
        // Count onsets: rising above a threshold after at least 100 ms of quiet.
        let mut onsets = 0;
        let mut quiet = usize::MAX;
        for [left, _] in audio.as_chunks::<2>().0 {
            if left.abs() > 0.1 {
                if quiet > (rate as usize) / 10 {
                    onsets += 1;
                }
                quiet = 0;
            } else {
                quiet = quiet.saturating_add(1);
            }
        }
        assert_eq!(onsets, 8);
    }

    #[test]
    fn cadence_uses_scale_degrees_one_four_five_one() {
        let c = cadence(60, false);
        assert_eq!(c[0], vec![48, 60, 64, 67]);
        assert_eq!(c[1], vec![53, 65, 69, 72]);
        assert_eq!(c[2], vec![55, 67, 71, 74]);
        let am = cadence(57, true);
        assert_eq!(am[0], vec![45, 57, 60, 64]);
    }

    #[test]
    fn generate_all_writes_files_and_manifest() {
        let dir = std::env::temp_dir().join(format!("lumindeck-fixtures-{}", std::process::id()));
        let manifest = generate_all(&dir).unwrap();
        assert_eq!(manifest.len(), 4 + CLICK_BPMS.len() + KEYS.len());
        for f in &manifest {
            assert!(dir.join(&f.file).exists(), "{} missing", f.file);
        }
        assert!(dir.join("manifest.json").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
