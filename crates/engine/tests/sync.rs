//! Two decks kept in time by the engine.

#![allow(clippy::unwrap_used, clippy::expect_used)] // test helpers may fail loudly

use std::sync::Arc;

use lumindeck_engine::TrackBuffer;
use lumindeck_engine::mixer::{MixerControl, Side};
use lumindeck_engine::renderer::{EngineCommand, EngineLink, Renderer, create};
use lumindeck_engine::state::DeckSnapshot;
use lumindeck_engine::track::TrackWriter;

const RATE: f64 = 48_000.0;
const BLOCK: usize = 480;

/// First beat and seconds per beat.
#[derive(Clone, Copy)]
struct Grid(f64, f64);
const SLOW: Grid = Grid(0.31, 60.0 / 120.0);
const FAST: Grid = Grid(0.12, 60.0 / 126.0);

struct Rig {
    renderer: Renderer,
    link: EngineLink,
    grids: [Grid; 2],
}

impl Rig {
    fn new(grids: [Grid; 2]) -> Self {
        let (renderer, link) = create(RATE as u32);
        let mut rig = Self {
            renderer,
            link,
            grids,
        };
        for (deck, grid) in grids.into_iter().enumerate() {
            rig.send(EngineCommand::Mixer(MixerControl::Assignment {
                deck,
                side: Side::Thru,
            }));
            rig.load(deck, grid);
        }
        rig
    }

    fn load(&mut self, deck: usize, grid: Grid) {
        let frames = 90 * RATE as usize;
        let track = Arc::new(TrackBuffer::new(RATE as u32, frames));
        let mut writer = TrackWriter::new(Arc::clone(&track));
        let audio: Vec<f32> = (0..frames)
            .flat_map(|i| [(i as f32 * 0.05).sin() * 0.2; 2])
            .collect();
        writer.push_interleaved(&audio);
        writer.finish();
        let beats: Vec<f64> = (0..170).map(|n| grid.0 + f64::from(n) * grid.1).collect();
        track.set_beats(&beats);
        self.grids[deck] = grid;
        self.send(EngineCommand::Load { deck, track });
    }

    fn send(&mut self, command: EngineCommand) {
        self.link.commands.push(command).unwrap();
    }

    fn sync(&mut self, deck: usize) {
        self.send(EngineCommand::Sync { deck, on: true });
    }

    fn play(&mut self, deck: usize) {
        self.send(EngineCommand::Play { deck });
    }

    fn run(&mut self, seconds: f64) -> Vec<f32> {
        let mut all = Vec::new();
        let mut out = [0.0; BLOCK * 2];
        for _ in 0..(seconds * RATE) as usize / BLOCK {
            self.renderer.process(&mut out, 0);
            all.extend(out.iter().step_by(2));
        }
        all
    }

    fn deck(&self, deck: usize) -> DeckSnapshot {
        self.link.shared.decks[deck].snapshot()
    }

    fn bpm(&self, deck: usize) -> f64 {
        60.0 / self.grids[deck].1 * self.deck(deck).pitch
    }

    /// How far deck B is ahead of deck A, in milliseconds.
    fn apart(&self) -> f64 {
        let beat = |deck: usize| {
            let Grid(first, length) = self.grids[deck];
            (self.deck(deck).position / RATE - first) / length
        };
        let beats = beat(1) - beat(0);
        (beats - beats.round()) * 60_000.0 / self.bpm(0)
    }

    fn assert_in_time(&self) {
        assert!((self.bpm(0) - self.bpm(1)).abs() < 1e-6);
        assert!(self.apart().abs() < 0.1, "{} ms apart", self.apart());
    }
}

#[test]
fn a_synced_deck_starts_on_the_beat_and_stays_there() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.play(0);
    rig.run(1.37);
    rig.sync(1);
    rig.run(0.1);
    assert!((rig.bpm(1) - 120.0).abs() < 1e-6, "ready before it plays");
    rig.play(1);
    rig.run(0.01);
    rig.assert_in_time();
    assert!(rig.deck(1).following && rig.deck(0).leading && !rig.deck(0).following);

    // The leader changes its mind, for good and for a moment.
    for ratio in [1.03, 0.94, 1.0] {
        rig.send(EngineCommand::SetPitch { deck: 0, ratio });
        rig.run(1.0);
        rig.assert_in_time();
    }
    for ratio in [1.04, 1.0] {
        rig.send(EngineCommand::Bend { deck: 0, ratio });
        rig.run(1.0);
        rig.assert_in_time();
    }
    rig.run(20.0);
    rig.assert_in_time();
}

#[test]
fn sync_pulls_a_playing_deck_over_without_a_click() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.play(0);
    rig.run(0.5);
    rig.play(1);
    rig.run(2.0);
    assert!(rig.apart().abs() > 20.0);
    rig.sync(1);
    let out = rig.run(0.5);
    rig.assert_in_time();
    let roughest = out
        .windows(2)
        .fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs()));
    assert!(roughest < 0.03, "{roughest}");
}

#[test]
fn a_hand_may_move_it_off_the_beat_and_a_cue_brings_it_back() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.play(0);
    rig.sync(1);
    rig.play(1);
    rig.run(1.0);
    rig.send(EngineCommand::Bend {
        deck: 1,
        ratio: 1.04,
    });
    rig.run(1.0);
    rig.send(EngineCommand::Bend {
        deck: 1,
        ratio: 1.0,
    });
    rig.run(0.1);
    let nudged = rig.apart();
    assert!((nudged - 40.0).abs() < 5.0, "{nudged}");
    rig.run(5.0);
    assert!((rig.apart() - nudged).abs() < 0.5, "stays where it was put");
    assert!((rig.bpm(1) - 120.0).abs() < 1e-6);

    // Scratching the leader does not throw the other deck around either.
    rig.send(EngineCommand::ScratchGrab { deck: 0 });
    rig.run(0.4);
    let before = rig.deck(1).position;
    rig.send(EngineCommand::ScratchRelease { deck: 0 });
    rig.run(1.0);
    let moved = (rig.deck(1).position - before) / RATE * 126.0 / 120.0;
    assert!((moved - 1.0).abs() < 0.011, "{moved}");

    rig.send(EngineCommand::HotCue {
        deck: 1,
        frame: 1_234_567.0,
        end: None,
        snap: false,
    });
    rig.run(0.2);
    rig.assert_in_time();
    let landed = rig.deck(1).position - 0.2 * RATE * 120.0 / 126.0;
    assert!((landed - 1_234_567.0).abs() < 0.26 * RATE);
}

#[test]
fn short_loops_and_rolls_come_out_in_time() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.play(0);
    rig.sync(1);
    rig.play(1);
    rig.run(1.0);
    let beat = FAST.1 * RATE;
    let start = rig.deck(1).position;
    // A third of a beat has no phase; four beats have.
    for (length, roll) in [(1.0 / 3.0, false), (4.0, false), (0.25, true)] {
        let end = start + length * beat;
        rig.send(if roll {
            EngineCommand::Roll {
                deck: 1,
                start,
                end,
            }
        } else {
            EngineCommand::SetLoop {
                deck: 1,
                start,
                end,
            }
        });
        rig.run(2.9);
        if length > 1.0 {
            rig.assert_in_time();
            assert!((start..end).contains(&rig.deck(1).position));
        }
    }
    rig.send(EngineCommand::EndRoll { deck: 1 });
    rig.run(0.1);
    rig.assert_in_time();
}

#[test]
fn the_lead_passes_on_and_the_fader_takes_over() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.sync(0);
    rig.play(0);
    rig.run(0.5);
    rig.sync(1);
    rig.play(1);
    rig.run(1.0);
    assert!(rig.deck(0).leading && rig.deck(1).following);

    // The first track is taken off; the second one goes on just as it was.
    rig.send(EngineCommand::Pause { deck: 0 });
    rig.run(0.1);
    rig.load(0, Grid(0.05, 60.0 / 95.0));
    rig.run(0.5);
    assert!(rig.deck(1).leading && rig.deck(0).following);
    assert!((rig.bpm(1) - 120.0).abs() < 1e-6 && (rig.bpm(0) - 120.0).abs() < 1e-6);
    rig.play(0);
    rig.run(0.5);
    rig.assert_in_time();

    // Whoever moves the fader of a synced deck wants to do it by ear.
    rig.send(EngineCommand::SetPitch {
        deck: 0,
        ratio: 1.1,
    });
    rig.run(0.1);
    assert!(!rig.deck(0).sync && (rig.deck(0).pitch - 1.1).abs() < 1e-9);
    assert!(rig.deck(1).sync && !rig.deck(1).following);
}

#[test]
fn a_snapped_hot_cue_keeps_the_beat_and_a_plain_one_is_exact() {
    let mut rig = Rig::new([SLOW, FAST]);
    let beat = SLOW.1 * RATE;
    let cue = (SLOW.0 + 20.0 * SLOW.1) * RATE;
    let phase = |position: f64| ((position / RATE - SLOW.0) / SLOW.1).rem_euclid(1.0);
    rig.play(0);
    for (wait, snap) in [(1.1, true), (0.8, true), (0.33, false)] {
        rig.run(wait);
        let before = rig.deck(0).position;
        rig.send(EngineCommand::HotCue {
            deck: 0,
            frame: cue,
            end: None,
            snap,
        });
        let out = rig.run(0.1);
        let ran = rig.deck(0).position - cue;
        if snap {
            let expected = phase(before + 0.1 * RATE);
            assert!((phase(rig.deck(0).position) - expected).abs() < 1e-6);
            assert!((ran - 0.1 * RATE).abs() <= beat / 2.0);
            // No gap either.
            assert!(out.chunks(480).all(|c| c.iter().any(|s| s.abs() > 0.05)));
        } else {
            assert!((ran - 0.1 * RATE).abs() < 0.01 * RATE, "{ran}");
        }
    }
}

#[test]
fn a_saved_loop_starts_looping_and_a_stopped_deck_plays_it_while_held() {
    let mut rig = Rig::new([SLOW, FAST]);
    let start = (SLOW.0 + 8.0 * SLOW.1) * RATE;
    let end = start + 2.0 * SLOW.1 * RATE;
    let press = EngineCommand::HotCue {
        deck: 0,
        frame: start,
        end: Some(end),
        snap: true,
    };
    rig.send(press);
    rig.run(1.5);
    let deck = rig.deck(0);
    assert!(deck.looping && deck.previewing && (start..end).contains(&deck.position));
    assert!(
        (deck.position - start - 0.5 * RATE).abs() < 1.0,
        "exact from rest"
    );
    rig.send(EngineCommand::CueEnd { deck: 0 });
    rig.run(0.1);
    assert_eq!(rig.deck(0).position, start);
    assert!(!rig.deck(0).playing);

    rig.send(EngineCommand::ExitLoop { deck: 0 });
    rig.send(EngineCommand::Seek {
        deck: 0,
        frame: 0.0,
    });
    rig.play(0);
    rig.run(0.77);
    rig.send(EngineCommand::HotCue {
        deck: 0,
        frame: start,
        end: Some(end),
        snap: true,
    });
    rig.run(3.0);
    let deck = rig.deck(0);
    assert!(deck.looping && !deck.previewing && (start..end).contains(&deck.position));
    assert_eq!((deck.loop_start, deck.loop_end), (start, end));
}

#[test]
fn the_cue_button_can_put_the_cue_on_the_beat() {
    let mut rig = Rig::new([SLOW, FAST]);
    let beat = (SLOW.0 + 5.0 * SLOW.1) * RATE;
    for (snap, wanted) in [(true, beat), (false, beat + 700.0)] {
        rig.send(EngineCommand::Seek {
            deck: 0,
            frame: beat + 700.0,
        });
        rig.send(EngineCommand::Cue { deck: 0, snap });
        rig.run(0.02);
        assert!((rig.deck(0).cue - wanted).abs() < 1e-6);
        // The record goes there too, so the next press plays from it.
        assert!((rig.deck(0).position - wanted).abs() < 1e-6);
    }
}

#[test]
fn a_synced_deck_is_back_on_the_beat_after_a_reverse() {
    let mut rig = Rig::new([SLOW, FAST]);
    rig.play(0);
    rig.run(2.0);
    rig.send(EngineCommand::Sync { deck: 1, on: true });
    rig.play(1);
    rig.run(3.0);
    for deck in [1, 0] {
        rig.send(EngineCommand::Reverse { deck, on: true });
        rig.run(0.83);
        assert!(rig.deck(deck).rate < -0.9);
        rig.send(EngineCommand::Reverse { deck, on: false });
        rig.run(4.0);
        let phase = |d: usize| {
            let Grid(first, beat) = rig.grids[d];
            (rig.deck(d).position / RATE - first) / beat
        };
        let apart = phase(1) - phase(0);
        assert!(
            (apart - apart.round()).abs() < 0.002,
            "deck {deck}: {apart}"
        );
    }
}
