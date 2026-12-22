//! Loops, rolls and beat jumps as heard at the output.

#![allow(clippy::unwrap_used, clippy::expect_used)] // test helpers may fail loudly

use std::sync::Arc;

use lumindeck_engine::TrackBuffer;
use lumindeck_engine::mixer::{MixerControl, Side};
use lumindeck_engine::renderer::{EngineCommand, EngineLink, Renderer, create};
use lumindeck_engine::state::DeckSnapshot;
use lumindeck_engine::track::TrackWriter;

const RATE: u32 = 48_000;
const BEAT: usize = 24_000;
const BLOCK: usize = 144;

struct Rig {
    renderer: Renderer,
    link: EngineLink,
}

impl Rig {
    fn new(seconds: usize, sound: impl Fn(usize) -> f32) -> Self {
        let frames = seconds * RATE as usize;
        let track = Arc::new(TrackBuffer::new(RATE, frames));
        let mut writer = TrackWriter::new(Arc::clone(&track));
        let audio: Vec<f32> = (0..frames).flat_map(|i| [sound(i); 2]).collect();
        writer.push_interleaved(&audio);
        writer.finish();
        let (renderer, link) = create(RATE);
        let mut rig = Self { renderer, link };
        rig.send(EngineCommand::Mixer(MixerControl::Assignment {
            deck: 0,
            side: Side::Thru,
        }));
        rig.send(EngineCommand::Load { deck: 0, track });
        rig
    }

    fn send(&mut self, command: EngineCommand) {
        self.link.commands.push(command).unwrap();
    }

    fn set_loop(&mut self, start: f64, end: f64) {
        self.send(EngineCommand::SetLoop {
            deck: 0,
            start,
            end,
        });
    }

    fn seek(&mut self, frame: f64) {
        self.send(EngineCommand::Seek { deck: 0, frame });
        self.run(2);
    }

    /// Left channel of the next blocks.
    fn run(&mut self, blocks: usize) -> Vec<f32> {
        let mut all = Vec::new();
        let mut out = [0.0; BLOCK * 2];
        for _ in 0..blocks {
            self.renderer.process(&mut out, 0);
            all.extend(out.iter().step_by(2));
        }
        all
    }

    fn deck(&self) -> DeckSnapshot {
        self.link.shared.decks[0].snapshot()
    }
}

fn sine(i: usize) -> f32 {
    (0.4 * (std::f64::consts::TAU * 440.0 * i as f64 / f64::from(RATE)).sin()) as f32
}

/// A click on every beat.
fn clicks(i: usize) -> f32 {
    let at = i % BEAT;
    if at < 96 {
        (at as f32 * 0.6).sin() * 0.8
    } else {
        0.0
    }
}

fn roughest(signal: &[f32]) -> f32 {
    signal
        .windows(2)
        .fold(0.0, |m, w| m.max((w[1] - w[0]).abs()))
}

/// Where each click starts.
fn onsets(signal: &[f32]) -> Vec<usize> {
    let mut found: Vec<usize> = Vec::new();
    for (i, s) in signal.iter().enumerate() {
        if s.abs() > 0.2 && found.last().is_none_or(|&last| i > last + 2_000) {
            found.push(i);
        }
    }
    found
}

#[test]
fn a_loop_repeats_in_time_for_as_long_as_it_is_on() {
    let mut rig = Rig::new(4, clicks);
    // Half a beat around the click on beat two: twice the clicks of the track itself.
    let (start, end) = (BEAT as f64 * 1.75, BEAT as f64 * 2.25);
    rig.seek(start);
    rig.set_loop(start, end);
    rig.send(EngineCommand::Play { deck: 0 });
    let found = onsets(&rig.run(2_000));
    assert!(found.len() >= 23, "{} clicks", found.len());
    for pair in found.windows(2) {
        assert_eq!(pair[1] - pair[0], BEAT / 2);
    }
    let deck = rig.deck();
    assert!(deck.looping && (start..end).contains(&deck.position));

    rig.send(EngineCommand::ExitLoop { deck: 0 });
    rig.run(200);
    let deck = rig.deck();
    assert!(!deck.looping && deck.position > end);
    assert_eq!((deck.loop_start, deck.loop_end), (start, end));
    // Back into it.
    rig.send(EngineCommand::Reloop { deck: 0 });
    rig.run(400);
    assert!(rig.deck().looping && (start..end).contains(&rig.deck().position));
}

#[test]
fn nothing_clicks_whatever_is_pressed_when() {
    for locked in [false, true] {
        let mut rig = Rig::new(20, sine);
        rig.send(EngineCommand::SetPitch {
            deck: 0,
            ratio: 1.06,
        });
        rig.send(EngineCommand::KeyLock {
            deck: 0,
            on: locked,
        });
        rig.run(40);
        rig.send(EngineCommand::Play { deck: 0 });
        let mut out = rig.run(100);
        let deck = 0;
        for round in 0..12 {
            let here = rig.deck().position;
            // Lengths that cut the tone anywhere, and presses that land anywhere in the loop.
            let long = 9_000.0 + 377.0 * f64::from(round);
            let steps = [
                EngineCommand::SetLoop {
                    deck,
                    start: here - 1_234.5,
                    end: here - 1_234.5 + long,
                },
                EngineCommand::SetLoop {
                    deck,
                    start: here - 1_234.5,
                    end: here - 1_234.5 + long / 4.0,
                },
                EngineCommand::ExitLoop { deck },
                EngineCommand::Roll {
                    deck,
                    start: here - 700.0,
                    end: here + 1_900.0,
                },
                EngineCommand::EndRoll { deck },
                EngineCommand::Jump {
                    deck,
                    frames: 5_432.1,
                },
                EngineCommand::Reloop { deck },
                EngineCommand::HotCue {
                    deck,
                    frame: here + 20_000.0,
                    end: None,
                    snap: false,
                },
            ];
            for step in steps {
                rig.send(step);
                out.extend(rig.run(37 + round as usize));
            }
        }
        assert!(roughest(&out) < 0.06, "locked {locked}: {}", roughest(&out));
        // And it never went quiet for longer than a jump takes.
        let quiet = out[2_000..]
            .chunks(1_200)
            .filter(|c| c.iter().all(|s| s.abs() < 0.05))
            .count();
        assert_eq!(quiet, 0, "locked {locked}");
    }
}

#[test]
fn a_roll_carries_on_where_the_track_would_have_been() {
    let mut rig = Rig::new(10, sine);
    rig.send(EngineCommand::Play { deck: 0 });
    rig.run(100);
    let here = rig.deck().position;
    let roll = |start: f64, length: f64| EngineCommand::Roll {
        deck: 0,
        start,
        end: start + length,
    };
    rig.send(roll(here, 6_000.0));
    rig.run(150);
    // A shorter one on top belongs to the same roll.
    rig.send(roll(here, 3_000.0));
    rig.run(150);
    assert!(rig.deck().looping && rig.deck().position < here + 3_000.0);
    rig.send(EngineCommand::EndRoll { deck: 0 });
    rig.run(1);
    assert!(!rig.deck().looping);
    assert_eq!(rig.deck().position, here + (301 * BLOCK) as f64);

    // A jump away ends the roll for good.
    rig.send(roll(rig.deck().position, 6_000.0));
    rig.run(20);
    rig.send(EngineCommand::HotCue {
        deck: 0,
        frame: rig.deck().position,
        end: None,
        snap: false,
    });
    rig.run(20);
    assert!(!rig.deck().looping);
    let before = rig.deck().position;
    rig.send(EngineCommand::EndRoll { deck: 0 });
    rig.run(1);
    assert_eq!(rig.deck().position, before + BLOCK as f64);
}

#[test]
fn a_beat_jump_keeps_the_beat() {
    let mut rig = Rig::new(10, clicks);
    rig.send(EngineCommand::Play { deck: 0 });
    let mut out = rig.run(400);
    for frames in [4.0, -2.0] {
        rig.send(EngineCommand::Jump {
            deck: 0,
            frames: frames * BEAT as f64,
        });
        out.extend(rig.run(400));
    }
    assert_eq!(rig.deck().position, (1_200 * BLOCK + 2 * BEAT) as f64);
    // The first click is under the fade of the start.
    for pair in onsets(&out)[1..].windows(2) {
        assert_eq!(pair[1] - pair[0], BEAT);
    }
    // There is no track to land on.
    for frames in [-1e9, 1e9, f64::NAN] {
        rig.send(EngineCommand::Jump { deck: 0, frames });
    }
    rig.run(1);
    assert_eq!(rig.deck().position, (1_201 * BLOCK + 2 * BEAT) as f64);
}

#[test]
fn a_loop_up_to_the_end_of_the_track_keeps_it_playing() {
    let mut rig = Rig::new(2, sine);
    rig.seek(90_000.0);
    rig.set_loop(84_000.0, 1e9);
    rig.send(EngineCommand::Play { deck: 0 });
    rig.run(400);
    let deck = rig.deck();
    assert_eq!(deck.loop_end, 96_000.0);
    assert!(deck.playing && (84_000.0..96_000.0).contains(&deck.position));
    // Too short to be one: the loop stays as it was.
    rig.set_loop(1_000.0, 1_010.0);
    rig.run(1);
    assert_eq!(rig.deck().loop_start, 84_000.0);
}

#[test]
fn a_reversed_deck_goes_round_the_loop_backwards_without_a_click() {
    let mut rig = Rig::new(10, clicks);
    let (start, end) = (BEAT as f64 * 5.75, BEAT as f64 * 6.25);
    rig.seek(start + 9_000.0);
    rig.set_loop(start, end);
    rig.send(EngineCommand::Reverse { deck: 0, on: true });
    rig.send(EngineCommand::Play { deck: 0 });
    let found = onsets(&rig.run(1_000));
    assert!(found.len() >= 11, "{} clicks", found.len());
    for pair in found.windows(2) {
        assert!((pair[1] - pair[0]).abs_diff(BEAT / 2) <= 2);
    }
    assert!((start..end).contains(&rig.deck().position));

    let mut rig = Rig::new(10, sine);
    rig.seek(100_000.0);
    // Not a whole number of waves, so a bad seam would show.
    rig.set_loop(96_000.0, 108_037.0);
    rig.send(EngineCommand::Play { deck: 0 });
    let mut out = rig.run(60);
    for on in [true, false, true] {
        rig.send(EngineCommand::Reverse { deck: 0, on });
        out.extend(rig.run(400));
    }
    assert!(rig.deck().looping && rig.deck().lapped);
    assert!(roughest(&out) < 0.035, "{}", roughest(&out));
}

#[test]
fn a_loop_set_just_behind_a_reversed_playhead_catches_it_in_time() {
    let mut rig = Rig::new(10, clicks);
    rig.seek(200_000.0);
    rig.send(EngineCommand::Reverse { deck: 0, on: true });
    rig.send(EngineCommand::Play { deck: 0 });
    rig.run(10);
    let here = rig.deck().position;
    // The page asks for what is heard, which the engine has passed by then.
    let (start, end) = (here + 1_500.0, here + 1_500.0 + BEAT as f64);
    rig.set_loop(start, end);
    rig.run(1);
    let deck = rig.deck();
    let expected = here + BEAT as f64 - BLOCK as f64;
    assert!((deck.position - expected).abs() < 1.0, "{}", deck.position);
    rig.run(1_000);
    assert!(rig.deck().looping && (start..end).contains(&rig.deck().position));
}
