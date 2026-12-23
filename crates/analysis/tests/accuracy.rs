//! The accuracy gate: tempo, grid, bars and key against music whose answers are known.
#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use lumindeck_analysis::{Facts, Listener};
use lumindeck_fixtures::{CLICK_BPMS, Style, click_track, generate_all, groove};

fn facts(mono: &[f32], rate: u32) -> Facts {
    let mut mix = Listener::new(rate);
    for piece in mono.chunks(10_000) {
        mix.push(piece.iter().map(|&x| [x, x]));
    }
    mix.analyse()
}

/// Checks the tempo, that every beat is where it should be, and that bars start on beat one.
fn check(name: &str, facts: &Facts, bpm: f64, start: f64, seconds: f64) {
    let tempo = facts
        .tempo
        .as_ref()
        .unwrap_or_else(|| panic!("{name}: no tempo"));
    let beat = 60.0 / bpm;
    let place = |t: f64| (t - start) / beat;
    let worst = tempo
        .beats
        .iter()
        .map(|&t| (place(t) - place(t).round()).abs() * beat * 1000.0)
        .fold(0.0, f64::max);
    let first = place(tempo.beats[tempo.first_bar]).round() as i64;
    println!(
        "{name}: {:.3} BPM, beats within {worst:.1} ms, bar starts on beat {}",
        tempo.bpm,
        first.rem_euclid(4) + 1
    );
    assert!((tempo.bpm - bpm).abs() < 0.02, "{name}: {}", tempo.bpm);
    assert!(worst < 4.0, "{name}: a beat is {worst:.1} ms off");
    assert_eq!(
        first.rem_euclid(4),
        0,
        "{name}: bars start on the wrong beat"
    );
    let expected = seconds / beat;
    assert!(
        (tempo.beats.len() as f64 - expected).abs() <= 1.0,
        "{name}: {} beats",
        tempo.beats.len()
    );
}

fn left(stereo: &[f32]) -> Vec<f32> {
    stereo.chunks(2).map(|frame| frame[0]).collect()
}

#[test]
fn click_tracks() {
    for &bpm in CLICK_BPMS {
        let audio = left(&click_track(bpm, 30.0, 44_100));
        check(
            &format!("click {bpm}"),
            &facts(&audio, 44_100),
            bpm,
            0.0,
            30.0,
        );
    }
    for (bpm, start) in [(127.53, 0.37), (100.7, 1.21), (140.0, 0.2)] {
        let mut audio = vec![0.0; (start * 48_000.0) as usize];
        audio.extend(left(&click_track(bpm, 60.0, 48_000)));
        check(
            &format!("late click {bpm}"),
            &facts(&audio, 48_000),
            bpm,
            start,
            60.0 + start,
        );
    }
}

#[test]
fn house() {
    for (bpm, start, rate) in [
        (124.0, 0.31, 44_100),
        (126.4, 0.0, 96_000),
        (128.0, 1.7, 48_000),
    ] {
        let audio = groove(Style::House, bpm, start, 90.0, rate);
        check(
            &format!("house {bpm}"),
            &facts(&audio, rate),
            bpm,
            start,
            90.0,
        );
    }
}

#[test]
fn broken_and_swung_beats() {
    for (style, bpm, start) in [
        (Style::DrumAndBass, 174.0, 0.4),
        (Style::DrumAndBass, 172.3, 0.0),
        (Style::HipHop, 88.0, 0.25),
        (Style::HipHop, 93.7, 0.6),
    ] {
        let audio = groove(style, bpm, start, 90.0, 44_100);
        check(
            &format!("{style:?} {bpm}"),
            &facts(&audio, 44_100),
            bpm,
            start,
            90.0,
        );
    }
}

/// Drums far below a wall of sound, as in a dense, heavily limited master.
#[test]
fn buried_drums() {
    let rate = 44_100;
    for (bpm, wall, hiss) in [(126.0, 0.3, 0.02), (122.4, 0.5, 0.05), (174.0, 0.3, 0.02)] {
        let style = if bpm > 150.0 {
            Style::DrumAndBass
        } else {
            Style::House
        };
        let mut seed = 99u64;
        let mut audio = groove(style, bpm, 0.4, 90.0, rate);
        for (i, sample) in audio.iter_mut().enumerate() {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let t = i as f64 / f64::from(rate);
            let chord: f64 = [110.0, 220.0, 277.2, 329.6, 440.0]
                .iter()
                .map(|f| (std::f64::consts::TAU * f * t).sin())
                .sum();
            let noise = seed as f64 / u64::MAX as f64 * 2.0 - 1.0;
            let sum = f64::from(*sample) + wall * 0.4 * chord + hiss * noise;
            *sample = (sum * 1.5).tanh() as f32;
        }
        check(
            &format!("buried {bpm}"),
            &facts(&audio, rate),
            bpm,
            0.4,
            90.0,
        );
    }
}

/// Drums with a hit on every sixteenth, those between the beats as sharp as those on it, and all of
/// them up to 5 ms early or late. `tempo` is the BPM at a time in seconds. Returns the beats too.
fn busy_drums(seconds: f64, tempo: impl Fn(f64) -> f64) -> (Vec<f32>, Vec<f64>) {
    let rate = 44_100.0;
    let mut seed = 77u64;
    let mut audio = vec![0.0f32; (seconds * rate) as usize];
    let mut beats = Vec::new();
    let (mut at, mut step) = (0.3, 0);
    while at < seconds - 0.3 {
        let (pitch, tone, hiss) = match step % 4 {
            0 => (60.0, 0.6, 0.25),
            2 => (190.0, 0.3, 0.3),
            _ => (330.0, 0.1, 0.25),
        };
        if step % 4 == 0 {
            beats.push(at);
        }
        let late = (seed % 1_000) as f64 / 1_000.0 * 0.01 - 0.005;
        for (i, sample) in audio[((at + late) * rate) as usize..]
            .iter_mut()
            .take(5_000)
            .enumerate()
        {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let noise = seed as f64 / u64::MAX as f64 * 2.0 - 1.0;
            let t = i as f64 / rate;
            let hit = tone * (std::f64::consts::TAU * pitch * t).sin() + hiss * noise;
            *sample += ((-t * 45.0).exp() * hit) as f32;
        }
        at += 15.0 / tempo(at);
        step += 1;
    }
    (audio, beats)
}

/// The rhythm between the beats must not be held against the beat.
#[test]
fn busy_drums_have_a_grid() {
    for bpm in [96.0, 120.0, 138.1] {
        let (audio, _) = busy_drums(90.0, |_| bpm);
        let tempo = facts(&audio, 44_100).tempo.expect("no tempo");
        assert!((tempo.bpm - bpm).abs() < 0.02, "{bpm}: {}", tempo.bpm);
    }
}

/// A tempo that bends by less than half a percent is close to a straight line, but not on it.
#[test]
fn a_slightly_bent_tempo_keeps_its_beats() {
    let (audio, played) = busy_drums(150.0, |t| 124.0 + 0.4 * (t * 0.09).sin());
    let tempo = facts(&audio, 44_100).tempo.expect("no tempo");
    assert!((tempo.bpm - 124.0).abs() < 0.5, "{}", tempo.bpm);
    let near = played
        .iter()
        .filter(|&&beat| tempo.beats.iter().any(|t| (t - beat).abs() < 0.025))
        .count();
    assert!(
        near * 10 > played.len() * 9,
        "{near} of {} beats",
        played.len()
    );
}

#[test]
fn the_grid_does_not_drift_over_a_long_track() {
    let audio = groove(Style::House, 125.95, 0.52, 300.0, 44_100);
    check("five minutes", &facts(&audio, 44_100), 125.95, 0.52, 300.0);
}

#[test]
fn a_live_drummer_keeps_the_beats_that_were_played() {
    let rate = 44_100;
    let mut audio = vec![0.0f32; rate * 60];
    let mut played = Vec::new();
    let mut at = 0.3f64;
    while at < 59.0 {
        played.push(at);
        for i in 0..4_000 {
            let t = i as f64 / rate as f64;
            audio[(at * rate as f64) as usize + i] =
                (0.7 * (-t * 40.0).exp() * (std::f64::consts::TAU * 180.0 * t).sin()) as f32;
        }
        at += 60.0 / (120.0 + 2.0 * (at * 0.2).sin());
    }
    let tempo = facts(&audio, rate as u32).tempo.expect("no tempo");
    assert!((tempo.bpm - 120.0).abs() < 2.0, "{}", tempo.bpm);
    for beat in played {
        let nearest = tempo
            .beats
            .iter()
            .map(|t| (t - beat).abs())
            .fold(1.0, f64::min);
        assert!(nearest < 0.012, "nothing near {beat:.2}: {nearest:.3}");
    }
}

#[test]
fn keys() {
    let folder = std::env::temp_dir().join(format!("lumindeck-keys-{}", std::process::id()));
    let names = [
        "C", "C#", "D", "Eb", "E", "F", "F#", "G", "Ab", "A", "Bb", "B",
    ];
    let mut checked = 0;
    for fixture in generate_all(&folder).unwrap() {
        let Some(want) = fixture.key else { continue };
        let audio: Vec<f32> = hound::WavReader::open(folder.join(&fixture.file))
            .unwrap()
            .samples::<i16>()
            .step_by(2)
            .map(|s| f32::from(s.unwrap()) / 32_768.0)
            .collect();
        let key = facts(&audio, fixture.sample_rate).key.expect(want);
        let mode = if key.minor { "minor" } else { "major" };
        assert_eq!(format!("{} {mode}", names[usize::from(key.tonic)]), want);
        checked += 1;
    }
    std::fs::remove_dir_all(&folder).unwrap();
    assert_eq!(checked, 6);
}

/// Syllable-like bursts at irregular moments.
#[test]
fn speech_has_no_grid() {
    let rate = 44_100.0;
    for seed in 1..=6u64 {
        let mut state = seed * 7_919;
        let mut noise = || {
            state ^= state << 13;
            state ^= state >> 7;
            state ^= state << 17;
            state as f64 / u64::MAX as f64 * 2.0 - 1.0
        };
        let mut audio = vec![0.0f32; 60 * 44_100];
        let mut at = 0.0;
        while at < 59.0 {
            let pitch = 120.0 + 40.0 * noise();
            let length = 0.12 + 0.05 * noise();
            for i in 0..(length * rate) as usize {
                let t = i as f64 / rate;
                let turn = std::f64::consts::TAU * pitch * t;
                audio[(at * rate) as usize + i] = (0.3 * turn.sin() * (5.0 * turn).sin()) as f32;
            }
            at += 0.25 + 0.17 * noise();
        }
        // The shorter a piece, the more easily it falls into step by chance.
        for piece in std::iter::once(&audio[..]).chain(audio.chunks(15 * 44_100)) {
            let tempo = facts(piece, 44_100).tempo;
            assert!(
                tempo.is_none(),
                "seed {seed}, {} s: {:?}",
                piece.len() / 44_100,
                tempo.map(|t| t.bpm)
            );
        }
    }
}

/// A 1 kHz tone at -23 dBFS on both sides is -23 LUFS by definition.
#[test]
fn loudness() {
    let tone = |rate: u32, db: f64, seconds: f64| -> Vec<f32> {
        let peak = 10f64.powf(db / 20.0);
        (0..(f64::from(rate) * seconds) as usize)
            .map(|i| {
                let t = i as f64 / f64::from(rate);
                (peak * (std::f64::consts::TAU * 997.0 * t).sin()) as f32
            })
            .collect()
    };
    for rate in [44_100, 48_000, 96_000] {
        for db in [-23.0, -9.0] {
            let lufs = facts(&tone(rate, db, 10.0), rate).loudness.unwrap();
            assert!((lufs - db).abs() < 0.1, "{db} dB at {rate}: {lufs:.2}");
        }
    }
    // A long quiet intro does not make a track count as quiet.
    let mut audio = tone(48_000, -60.0, 20.0);
    audio.extend(tone(48_000, -12.0, 10.0));
    let lufs = facts(&audio, 48_000).loudness.unwrap();
    assert!((lufs + 12.0).abs() < 0.3, "{lufs:.2}");
}

#[test]
fn sound_without_a_beat_has_no_grid() {
    let rate = 44_100;
    let mut seed = 5u64;
    let mut noise = || {
        seed ^= seed << 13;
        seed ^= seed >> 7;
        seed ^= seed << 17;
        (seed as f64 / u64::MAX as f64 * 2.0 - 1.0) as f32
    };
    let hiss: Vec<f32> = (0..rate * 30).map(|_| 0.3 * noise()).collect();
    let pad: Vec<f32> = (0..rate * 30)
        .map(|i| {
            let t = i as f64 / rate as f64;
            let chord: f64 = [220.0, 261.6, 329.6]
                .iter()
                .map(|f| (std::f64::consts::TAU * f * t).sin())
                .sum();
            (0.1 * chord) as f32
        })
        .collect();
    let hiss = facts(&hiss, rate as u32);
    assert_eq!((hiss.tempo, hiss.key), (None, None));
    let pad = facts(&pad, rate as u32);
    assert!(pad.tempo.is_none(), "{:?}", pad.tempo.map(|t| t.bpm));
    assert!(pad.key.is_some_and(|key| key.minor && key.tonic == 9));
    for nothing in [
        vec![],
        vec![0.0; 100],
        vec![0.0; rate * 5],
        vec![f32::NAN; rate],
    ] {
        assert_eq!(facts(&nothing, rate as u32), Facts::default());
    }
}
