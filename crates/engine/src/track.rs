//! Decoded track storage shared between the decode worker and the audio thread.
//!
//! A track is stored as interleaved stereo `f32` at the engine sample rate, split into fixed-size
//! chunks. The decode worker fills chunks one at a time and publishes each with a `OnceLock`; the
//! audio thread reads only published chunks. Reading never allocates or locks: `OnceLock::get` is
//! a single atomic load once the value is set.

use std::sync::OnceLock;
use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};

use crate::sync::BeatGrid;

/// Frames per chunk (power of two so frame indexing is a shift and a mask).
pub const CHUNK_SHIFT: u32 = 16;
pub const CHUNK_FRAMES: usize = 1 << CHUNK_SHIFT;
const CHUNK_MASK: usize = CHUNK_FRAMES - 1;
/// Channels stored per frame. Mono sources are duplicated, multichannel sources keep L/R.
pub const STORED_CHANNELS: usize = 2;
/// Longest track the buffer can hold. The chunk table is sized for this up front so it never
/// grows while the audio thread reads it.
pub const MAX_TRACK_SECONDS: usize = 3 * 60 * 60;

/// Interleaved stereo PCM for one loaded track.
#[derive(Debug)]
pub struct TrackBuffer {
    sample_rate: u32,
    chunks: Box<[OnceLock<Box<[f32]>>]>,
    /// Frames that are written and safe to read.
    frames_ready: AtomicUsize,
    /// Best estimate of the final length in frames (exact once `complete`).
    frames_estimate: AtomicUsize,
    complete: AtomicBool,
    failed: AtomicBool,
    cancelled: AtomicBool,
    /// Set once the track has been analysed, if it has a beat.
    beats: OnceLock<BeatGrid>,
    /// Process-unique id so the UI can tell tracks apart.
    id: u64,
}

static NEXT_TRACK_ID: AtomicU64 = AtomicU64::new(1);

impl TrackBuffer {
    /// Creates an empty buffer for audio at `sample_rate`. Allocates only the chunk table.
    pub fn new(sample_rate: u32, frames_estimate: usize) -> Self {
        let max_frames = MAX_TRACK_SECONDS * sample_rate as usize;
        let chunk_count = max_frames.div_ceil(CHUNK_FRAMES);
        let chunks = (0..chunk_count).map(|_| OnceLock::new()).collect();
        Self {
            sample_rate,
            chunks,
            frames_ready: AtomicUsize::new(0),
            frames_estimate: AtomicUsize::new(frames_estimate),
            complete: AtomicBool::new(false),
            failed: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            beats: OnceLock::new(),
            id: NEXT_TRACK_ID.fetch_add(1, Ordering::Relaxed),
        }
    }

    pub fn id(&self) -> u64 {
        self.id
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    /// Tells the engine where the beats are, in seconds. Only the first grid counts.
    pub fn set_beats(&self, seconds: &[f64]) {
        let rate = f64::from(self.sample_rate);
        if let Some(grid) = BeatGrid::new(seconds.iter().map(|s| s * rate).collect()) {
            let _ = self.beats.set(grid);
        }
    }

    #[inline]
    pub(crate) fn beats(&self) -> Option<&BeatGrid> {
        self.beats.get()
    }

    /// Frames currently readable.
    #[inline]
    pub fn frames_ready(&self) -> usize {
        self.frames_ready.load(Ordering::Acquire)
    }

    /// Expected total length; exact once [`is_complete`](Self::is_complete) is true.
    pub fn frames_estimate(&self) -> usize {
        self.frames_estimate.load(Ordering::Relaxed)
    }

    #[inline]
    pub fn is_complete(&self) -> bool {
        self.complete.load(Ordering::Acquire)
    }

    pub fn has_failed(&self) -> bool {
        self.failed.load(Ordering::Acquire)
    }

    /// Asks the decode worker to stop early (the track was replaced or unloaded).
    pub fn cancel(&self) {
        self.cancelled.store(true, Ordering::Release);
    }

    pub fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::Acquire)
    }

    /// Reads one stereo frame. Returns silence outside the readable range.
    /// `ready` is the caller's cached [`frames_ready`](Self::frames_ready) for this block.
    #[inline]
    pub fn frame(&self, index: isize, ready: usize) -> [f32; 2] {
        if index < 0 || index as usize >= ready {
            return [0.0, 0.0];
        }
        let index = index as usize;
        match self
            .chunks
            .get(index >> CHUNK_SHIFT)
            .and_then(OnceLock::get)
        {
            Some(chunk) => {
                let at = (index & CHUNK_MASK) * STORED_CHANNELS;
                match (chunk.get(at), chunk.get(at + 1)) {
                    (Some(&l), Some(&r)) => [l, r],
                    _ => [0.0, 0.0],
                }
            }
            None => [0.0, 0.0],
        }
    }
}

/// Write side of a [`TrackBuffer`], owned by the decode worker.
#[derive(Debug)]
pub struct TrackWriter {
    buffer: std::sync::Arc<TrackBuffer>,
    current: Vec<f32>,
    chunk_index: usize,
    frames_written: usize,
}

impl TrackWriter {
    pub fn new(buffer: std::sync::Arc<TrackBuffer>) -> Self {
        Self {
            buffer,
            current: Vec::with_capacity(CHUNK_FRAMES * STORED_CHANNELS),
            chunk_index: 0,
            frames_written: 0,
        }
    }

    pub fn buffer(&self) -> &std::sync::Arc<TrackBuffer> {
        &self.buffer
    }

    pub fn frames_written(&self) -> usize {
        self.frames_written
    }

    /// Appends interleaved stereo frames. Returns `false` once the buffer is full
    /// ([`MAX_TRACK_SECONDS`]); the remaining audio is dropped.
    pub fn push_interleaved(&mut self, mut samples: &[f32]) -> bool {
        while !samples.is_empty() {
            if self.chunk_index >= self.buffer.chunks.len() {
                return false;
            }
            let space = CHUNK_FRAMES * STORED_CHANNELS - self.current.len();
            let take = space.min(samples.len() - samples.len() % STORED_CHANNELS);
            let (now, rest) = samples.split_at(take);
            self.current.extend_from_slice(now);
            self.frames_written += now.len() / STORED_CHANNELS;
            samples = rest;
            if self.current.len() == CHUNK_FRAMES * STORED_CHANNELS {
                self.publish_current(CHUNK_FRAMES);
            }
            if take == 0 {
                // An odd trailing sample; callers always pass whole frames.
                break;
            }
        }
        true
    }

    fn publish_current(&mut self, valid_frames: usize) {
        let mut chunk = std::mem::replace(
            &mut self.current,
            Vec::with_capacity(CHUNK_FRAMES * STORED_CHANNELS),
        );
        chunk.resize(CHUNK_FRAMES * STORED_CHANNELS, 0.0);
        if let Some(slot) = self.buffer.chunks.get(self.chunk_index) {
            // A slot is only ever set once, by this writer, so this cannot fail.
            let _ = slot.set(chunk.into_boxed_slice());
            let ready = self.chunk_index * CHUNK_FRAMES + valid_frames;
            self.buffer.frames_ready.store(ready, Ordering::Release);
            if ready > self.buffer.frames_estimate() {
                self.buffer.frames_estimate.store(ready, Ordering::Relaxed);
            }
        }
        self.chunk_index += 1;
    }

    /// Publishes the final partial chunk and marks the track complete.
    pub fn finish(self) {
        self.close(false);
    }

    /// Marks the track as failed; frames already published stay playable.
    pub fn fail(self) {
        self.close(true);
    }

    fn close(mut self, failed: bool) {
        if failed {
            self.buffer.failed.store(true, Ordering::Release);
        }
        let tail = self.current.len() / STORED_CHANNELS;
        if tail > 0 {
            self.publish_current(tail);
        }
        self.buffer
            .frames_estimate
            .store(self.frames_written, Ordering::Relaxed);
        self.buffer.complete.store(true, Ordering::Release);
    }
}

impl Drop for TrackWriter {
    /// A writer dropped without `finish` (for example a panicking decode thread) marks the track
    /// failed and complete, so it never looks like it is still loading.
    fn drop(&mut self) {
        if !self.buffer.is_complete() {
            self.buffer.failed.store(true, Ordering::Release);
            self.buffer
                .frames_estimate
                .store(self.buffer.frames_ready(), Ordering::Relaxed);
            self.buffer.complete.store(true, Ordering::Release);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    fn ramp(frames: usize) -> Vec<f32> {
        (0..frames).flat_map(|i| [i as f32, -(i as f32)]).collect()
    }

    #[test]
    fn frames_become_readable_per_chunk_and_on_finish() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let mut writer = TrackWriter::new(buffer.clone());
        let total = CHUNK_FRAMES + 1000;
        writer.push_interleaved(&ramp(total));
        assert_eq!(buffer.frames_ready(), CHUNK_FRAMES);
        assert!(!buffer.is_complete());
        writer.finish();
        assert_eq!(buffer.frames_ready(), total);
        assert_eq!(buffer.frames_estimate(), total);
        assert!(buffer.is_complete());

        let ready = buffer.frames_ready();
        assert_eq!(buffer.frame(0, ready), [0.0, 0.0]);
        let last = (total - 1) as isize;
        assert_eq!(buffer.frame(last, ready), [last as f32, -(last as f32)]);
        let boundary = CHUNK_FRAMES as isize;
        assert_eq!(
            buffer.frame(boundary, ready),
            [boundary as f32, -(boundary as f32)]
        );
    }

    #[test]
    fn out_of_range_reads_are_silent() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let mut writer = TrackWriter::new(buffer.clone());
        writer.push_interleaved(&ramp(10));
        writer.finish();
        let ready = buffer.frames_ready();
        assert_eq!(buffer.frame(-1, ready), [0.0, 0.0]);
        assert_eq!(buffer.frame(10, ready), [0.0, 0.0]);
        assert_eq!(buffer.frame(9, ready), [9.0, -9.0]);
    }

    #[test]
    fn dropped_writer_marks_track_failed_and_complete() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let mut writer = TrackWriter::new(buffer.clone());
        writer.push_interleaved(&ramp(CHUNK_FRAMES + 5));
        drop(writer);
        assert!(buffer.is_complete());
        assert!(buffer.has_failed());
        assert_eq!(buffer.frames_estimate(), CHUNK_FRAMES);
    }

    #[test]
    fn track_ids_are_unique() {
        let a = TrackBuffer::new(44_100, 0);
        let b = TrackBuffer::new(44_100, 0);
        assert_ne!(a.id(), b.id());
    }
}
