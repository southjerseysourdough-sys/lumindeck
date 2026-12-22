//! The part of an audio callback that does not depend on how the device is driven.

use std::sync::Arc;
use std::sync::atomic::Ordering;
use std::time::Instant;

use crate::renderer::{CallbackTimer, MAX_BLOCK_FRAMES, Renderer, Shared};

/// Everything the audio callback owns. All buffers are allocated before the stream starts.
pub(super) struct BlockRenderer {
    renderer: Renderer,
    pub(super) shared: Arc<Shared>,
    scratch: Box<[f32]>,
    timer: CallbackTimer,
    rate: u32,
}

impl BlockRenderer {
    pub(super) fn new(renderer: Renderer, shared: Arc<Shared>) -> Self {
        Self {
            rate: renderer.sample_rate(),
            renderer,
            shared,
            scratch: vec![0.0f32; MAX_BLOCK_FRAMES * 2].into_boxed_slice(),
            timer: CallbackTimer::default(),
        }
    }

    /// Renders `frames` frames whose first one is heard `latency_ns` after `start`. `write`
    /// receives the index of each block's first frame and its frames for outputs 1 to 4.
    pub(super) fn run(
        &mut self,
        start: Instant,
        latency_ns: u64,
        frames: usize,
        mut write: impl FnMut(usize, &mut dyn Iterator<Item = [f32; 4]>),
    ) {
        let counters = &self.shared.counters;
        let now_ns = self.shared.nanos_since_start(start);
        counters
            .output_latency_ns
            .store(latency_ns, Ordering::Relaxed);
        counters.last_callback_ns.store(now_ns, Ordering::Relaxed);
        let mut heard_at = now_ns + latency_ns;
        let mut done = 0;
        while done < frames {
            let block = (frames - done).min(MAX_BLOCK_FRAMES);
            let stereo = &mut self.scratch[..block * 2];
            self.renderer.process(stereo, heard_at);
            let main = stereo.as_chunks::<2>().0;
            let phones = self.renderer.phones(block);
            let mut quads = main
                .iter()
                .zip(phones)
                .map(|(&[l, r], &[cue_l, cue_r])| [l, r, cue_l, cue_r]);
            write(done, &mut quads);
            heard_at += block as u64 * 1_000_000_000 / u64::from(self.rate.max(1));
            done += block;
        }
        self.timer
            .record(&self.shared.counters, start, frames, self.rate);
    }
}

/// Runs the callback body, asserting in debug builds with `alloc-guard` that it never allocates.
#[inline]
pub(super) fn guarded<R>(body: impl FnOnce() -> R) -> R {
    #[cfg(feature = "alloc-guard")]
    return assert_no_alloc::assert_no_alloc(body);
    #[cfg(not(feature = "alloc-guard"))]
    body()
}
