//! Lock-free state published by the audio thread and read by control threads.

use std::sync::atomic::{AtomicU32, AtomicU64, Ordering, fence};

use serde::Serialize;

/// A single-writer sequence lock over `N` 64-bit words. The writer (audio thread) never waits;
/// readers retry if they observe a write in progress.
#[derive(Debug)]
pub struct SeqLock<const N: usize> {
    seq: AtomicU64,
    words: [AtomicU64; N],
}

impl<const N: usize> Default for SeqLock<N> {
    fn default() -> Self {
        Self {
            seq: AtomicU64::new(0),
            words: std::array::from_fn(|_| AtomicU64::new(0)),
        }
    }
}

impl<const N: usize> SeqLock<N> {
    /// Must only be called from one thread at a time.
    #[inline]
    pub fn write(&self, values: &[u64; N]) {
        let seq = self.seq.load(Ordering::Relaxed);
        self.seq.store(seq.wrapping_add(1), Ordering::Relaxed);
        fence(Ordering::Release);
        for (word, value) in self.words.iter().zip(values) {
            word.store(*value, Ordering::Relaxed);
        }
        self.seq.store(seq.wrapping_add(2), Ordering::Release);
    }

    /// Returns a consistent snapshot.
    pub fn read(&self) -> [u64; N] {
        loop {
            let before = self.seq.load(Ordering::Acquire);
            if before % 2 == 1 {
                std::hint::spin_loop();
                continue;
            }
            let values = std::array::from_fn(|i| self.words[i].load(Ordering::Relaxed));
            fence(Ordering::Acquire);
            if self.seq.load(Ordering::Relaxed) == before {
                return values;
            }
        }
    }
}

/// What the UI needs to draw one deck. Positions are in engine frames.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeckSnapshot {
    /// Id of the loaded track, 0 when empty.
    pub track_id: u64,
    pub playing: bool,
    /// Playhead at `engine_time_ns`, in frames.
    pub position: f64,
    /// Frames advanced per output frame (1.0 = normal speed, 0 when paused).
    pub rate: f64,
    pub frames_ready: u64,
    pub frames_total: u64,
    pub loading: bool,
    /// Nanoseconds since engine start at which `position` is heard (includes output latency).
    pub engine_time_ns: u64,
    pub sample_rate: u32,
    /// Motor speed ratio set by the pitch fader and 33/45 switch (1.0 = 33⅓ rpm, no pitch).
    pub pitch: f64,
    /// The key stays put when the tempo changes.
    pub key_lock: bool,
    /// Key change in semitones.
    pub key_shift: i32,
    /// The cue point, in frames.
    pub cue: f64,
    /// Plays only while a cue is held, then returns to it.
    pub previewing: bool,
    /// The last loop set, in frames; both 0 without one.
    pub loop_start: f64,
    pub loop_end: f64,
    /// That loop repeats now.
    pub looping: bool,
    /// The playhead came round the loop, so just after its start the end of it is still heard.
    pub lapped: bool,
    /// The motor runs backwards.
    pub reverse: bool,
    /// The sync switch is on.
    pub sync: bool,
    /// Tempo and beat come from the leading deck now.
    pub following: bool,
    /// Another deck follows this one.
    pub leading: bool,
}

const DECK_WORDS: usize = 12;
/// Pitch is stored XORed with 1.0, so the zeroed state before the first publish reads as 1.0.
const UNITY_BITS: u64 = 1.0f64.to_bits();

/// Seqlock-backed [`DeckSnapshot`].
#[derive(Debug, Default)]
pub struct DeckState(SeqLock<DECK_WORDS>);

impl DeckState {
    #[inline]
    pub fn publish(&self, s: &DeckSnapshot) {
        let flags = u64::from(s.playing) | (u64::from(s.loading) << 1)
            | (u64::from(s.key_lock) << 2)
            | (u64::from(s.previewing) << 3)
            | (u64::from(s.looping) << 4)
            | (u64::from(s.lapped) << 5)
            | (u64::from(s.sync) << 6)
            | (u64::from(s.following) << 7)
            | (u64::from(s.leading) << 8)
            | (u64::from(s.reverse) << 9)
            // The shift fills the top half, sign included.
            | (u64::from(s.key_shift.cast_unsigned()) << 32);
        self.0.write(&[
            s.track_id,
            flags,
            s.position.to_bits(),
            s.rate.to_bits(),
            s.frames_ready,
            s.frames_total,
            s.engine_time_ns,
            u64::from(s.sample_rate),
            s.pitch.to_bits() ^ UNITY_BITS,
            s.cue.to_bits(),
            s.loop_start.to_bits(),
            s.loop_end.to_bits(),
        ]);
    }

    pub fn snapshot(&self) -> DeckSnapshot {
        let w = self.0.read();
        DeckSnapshot {
            track_id: w[0],
            playing: w[1] & 1 != 0,
            loading: w[1] & 2 != 0,
            position: f64::from_bits(w[2]),
            rate: f64::from_bits(w[3]),
            frames_ready: w[4],
            frames_total: w[5],
            engine_time_ns: w[6],
            sample_rate: u32::try_from(w[7]).unwrap_or(0),
            pitch: f64::from_bits(w[8] ^ UNITY_BITS),
            key_lock: w[1] & 4 != 0,
            key_shift: ((w[1] >> 32) as u32).cast_signed(),
            cue: f64::from_bits(w[9]),
            previewing: w[1] & 8 != 0,
            loop_start: f64::from_bits(w[10]),
            loop_end: f64::from_bits(w[11]),
            looping: w[1] & 16 != 0,
            lapped: w[1] & 32 != 0,
            sync: w[1] & 64 != 0,
            following: w[1] & 128 != 0,
            leading: w[1] & 256 != 0,
            reverse: w[1] & 512 != 0,
        }
    }
}

/// A stream without a callback for this long has stopped; the longest normal wait is tens of ms.
const SILENT_NS: u64 = 1_000_000_000;

/// Counters for the stress and settings views. All written by the audio thread except the
/// device fields, which the output thread sets once.
#[derive(Debug, Default)]
pub struct EngineCounters {
    pub callbacks: AtomicU64,
    /// Callbacks whose processing took longer than the audio they produced.
    pub overruns: AtomicU64,
    /// Callbacks that arrived later than 1.5 buffer periods after the previous one.
    pub late_callbacks: AtomicU64,
    /// Longest gap between the starts of two callbacks since the last reset, in nanoseconds. A gap
    /// longer than the audio already queued in the device (about the output latency) starves it.
    pub worst_gap_ns: AtomicU64,
    /// Underruns reported by the audio backend itself.
    pub backend_xruns: AtomicU64,
    /// Peak processing load since the last reset, as `f32` bits (1.0 = 100 % of the period).
    pub peak_load: AtomicU32,
    /// Smoothed processing load, as `f32` bits.
    pub average_load: AtomicU32,
    pub last_buffer_frames: AtomicU32,
    /// Output latency the backend reports (callback to DAC), in nanoseconds.
    pub output_latency_ns: AtomicU64,
    pub sample_rate: AtomicU32,
    pub channels: AtomicU32,
    pub requested_buffer_frames: AtomicU32,
    pub stream_errors: AtomicU64,
    /// Engine clock at the start of the latest callback (at creation before the first one).
    pub last_callback_ns: AtomicU64,
}

/// Plain copy of [`EngineCounters`] for sending to the UI.
#[derive(Debug, Clone, Copy, Default, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EngineStats {
    pub callbacks: u64,
    pub overruns: u64,
    pub late_callbacks: u64,
    pub worst_gap_ms: f64,
    pub backend_xruns: u64,
    pub peak_load: f32,
    pub average_load: f32,
    pub buffer_frames: u32,
    pub requested_buffer_frames: u32,
    pub output_latency_ms: f64,
    pub sample_rate: u32,
    pub channels: u32,
    pub stream_errors: u64,
    /// No callback has arrived for a second: the device went away and audio has stopped. Judged
    /// by callbacks because backends report the same error codes for harmless changes.
    pub stream_lost: bool,
}

impl EngineStats {
    /// Audio the device holds right after a callback: what was queued when it began plus the
    /// buffer it added. 0 when the backend reports no latency.
    pub fn queued_ms(&self) -> f64 {
        if self.output_latency_ms > 0.0 {
            self.output_latency_ms
                + f64::from(self.buffer_frames) * 1000.0 / f64::from(self.sample_rate.max(1))
        } else {
            0.0
        }
    }

    /// True when some wait between callbacks was longer than the audio queued in the device, so
    /// the device ran dry. Without a reported latency this cannot be judged.
    pub fn gap_exceeded_queue(&self) -> bool {
        self.queued_ms() > 0.0 && self.worst_gap_ms > self.queued_ms()
    }

    /// No sign that the listener heard a dropout: no overrun, no backend xrun, no stream error,
    /// and no gap long enough to drain the device. Late callbacks alone are jitter, not dropouts.
    /// Mirrored by `audioHealthy` in `src/lib/engine/health.ts`.
    pub fn healthy(&self) -> bool {
        self.overruns == 0
            && self.backend_xruns == 0
            && self.stream_errors == 0
            && !self.stream_lost
            && !self.gap_exceeded_queue()
    }
}

impl EngineCounters {
    /// `now_ns` is the engine clock, to tell whether callbacks still arrive.
    pub fn stats(&self, now_ns: u64) -> EngineStats {
        let r = Ordering::Relaxed;
        EngineStats {
            callbacks: self.callbacks.load(r),
            overruns: self.overruns.load(r),
            late_callbacks: self.late_callbacks.load(r),
            worst_gap_ms: self.worst_gap_ns.load(r) as f64 / 1.0e6,
            backend_xruns: self.backend_xruns.load(r),
            peak_load: f32::from_bits(self.peak_load.load(r)),
            average_load: f32::from_bits(self.average_load.load(r)),
            buffer_frames: self.last_buffer_frames.load(r),
            requested_buffer_frames: self.requested_buffer_frames.load(r),
            output_latency_ms: self.output_latency_ns.load(r) as f64 / 1.0e6,
            sample_rate: self.sample_rate.load(r),
            channels: self.channels.load(r),
            stream_errors: self.stream_errors.load(r),
            stream_lost: now_ns.saturating_sub(self.last_callback_ns.load(r)) > SILENT_NS,
        }
    }

    /// Clears the dropout counters and peak load.
    pub fn reset(&self) {
        let r = Ordering::Relaxed;
        self.overruns.store(0, r);
        self.late_callbacks.store(0, r);
        self.worst_gap_ns.store(0, r);
        self.backend_xruns.store(0, r);
        self.peak_load.store(0f32.to_bits(), r);
        self.stream_errors.store(0, r);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicBool;

    #[test]
    fn health_ignores_jitter_but_not_starvation() {
        let base = EngineStats {
            callbacks: 1000,
            late_callbacks: 3,
            worst_gap_ms: 18.0,
            output_latency_ms: 21.0,
            buffer_frames: 960,
            sample_rate: 96_000,
            ..EngineStats::default()
        };
        assert!(base.healthy());
        // 21 ms queued plus the 10 ms buffer just written.
        assert!((base.queued_ms() - 31.0).abs() < 1e-9);
        assert!(
            EngineStats {
                worst_gap_ms: 30.0,
                ..base
            }
            .healthy()
        );
        assert!(
            !EngineStats {
                stream_lost: true,
                ..base
            }
            .healthy()
        );
        assert!(
            !EngineStats {
                worst_gap_ms: 40.0,
                ..base
            }
            .healthy()
        );
        assert!(
            !EngineStats {
                overruns: 1,
                ..base
            }
            .healthy()
        );
        assert!(
            !EngineStats {
                backend_xruns: 1,
                ..base
            }
            .healthy()
        );
        assert!(
            !EngineStats {
                stream_errors: 1,
                ..base
            }
            .healthy()
        );
        // Without a reported latency a long gap cannot be judged either way.
        assert!(
            EngineStats {
                worst_gap_ms: 40.0,
                output_latency_ms: 0.0,
                ..base
            }
            .healthy()
        );
    }

    #[test]
    fn a_stream_without_callbacks_for_a_second_is_lost() {
        let counters = EngineCounters::default();
        counters
            .last_callback_ns
            .store(5_000_000_000, Ordering::Relaxed);
        assert!(!counters.stats(5_050_000_000).stream_lost);
        // A callback can start just after `now` was read.
        assert!(!counters.stats(4_999_000_000).stream_lost);
        assert!(counters.stats(6_100_000_000).stream_lost);
    }

    #[test]
    fn deck_snapshot_round_trips() {
        let state = DeckState::default();
        assert_eq!(state.snapshot().pitch, 1.0, "unity before first publish");
        let s = DeckSnapshot {
            track_id: 7,
            playing: true,
            position: 12_345.5,
            rate: 1.0,
            frames_ready: 100,
            frames_total: 200,
            loading: true,
            engine_time_ns: 99,
            sample_rate: 48_000,
            pitch: 1.35,
            key_lock: true,
            key_shift: -5,
            cue: 678.25,
            previewing: true,
            loop_start: 1.5,
            loop_end: 9_000.0,
            looping: true,
            lapped: true,
            sync: true,
            following: true,
            reverse: true,
            leading: true,
        };
        state.publish(&s);
        assert_eq!(state.snapshot(), s);
    }

    #[test]
    fn readers_never_see_torn_writes() {
        let lock = Arc::new(SeqLock::<4>::default());
        let stop = Arc::new(AtomicBool::new(false));
        let writer = {
            let lock = lock.clone();
            let stop = stop.clone();
            std::thread::spawn(move || {
                let mut i = 0u64;
                while !stop.load(Ordering::Relaxed) {
                    lock.write(&[i, i, i, i]);
                    i += 1;
                }
            })
        };
        for _ in 0..200_000 {
            let v = lock.read();
            assert!(v.iter().all(|&x| x == v[0]), "torn read: {v:?}");
        }
        stop.store(true, Ordering::Relaxed);
        writer.join().unwrap();
    }
}
