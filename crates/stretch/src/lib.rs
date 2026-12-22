//! Time stretching for key lock: changes the tempo of stereo audio without changing its key.
//!
//! A thin safe wrapper over the vendored Signalsmith Stretch headers (MIT, see `vendor/`). Creating
//! a [`Stretch`] allocates; everything else is safe to call on the audio thread. The heavy spectral
//! work is split evenly over the output frames, so a callback never has to pay for a whole FFT.
#![allow(unsafe_code)] // The C++ interface below is this crate's only reason to exist.

use std::ffi::c_int;
use std::ptr::NonNull;

#[repr(C)]
struct Raw {
    _private: [u8; 0],
}

unsafe extern "C" {
    fn lumindeck_stretch_new(block: c_int, interval: c_int) -> *mut Raw;
    fn lumindeck_stretch_free(stretch: *mut Raw);
    fn lumindeck_stretch_input_latency(stretch: *const Raw) -> c_int;
    fn lumindeck_stretch_output_latency(stretch: *const Raw) -> c_int;
    fn lumindeck_stretch_reset(stretch: *mut Raw);
    fn lumindeck_stretch_seek(stretch: *mut Raw, input: *const f32, frames: c_int, rate: f64);
    fn lumindeck_stretch_process(
        stretch: *mut Raw,
        input: *const f32,
        input_frames: c_int,
        output: *mut f32,
        output_frames: c_int,
    );
    #[cfg(feature = "count-allocs")]
    fn lumindeck_stretch_allocations() -> usize;
}

/// Longest slice passed to C++ in one call, in frames; far above any audio block.
const MAX_FRAMES: usize = 1 << 20;

fn frames(samples: &[f32]) -> c_int {
    (samples.len() / 2).min(MAX_FRAMES) as c_int
}

/// Stereo time stretcher.
#[derive(Debug)]
pub struct Stretch {
    raw: NonNull<Raw>,
    input_latency: usize,
    output_latency: usize,
    window: usize,
}

// SAFETY: the C++ object owns all its memory and uses no thread-local or shared state, so it may
// move between threads. It is not `Sync`; every call that changes it takes `&mut self`.
unsafe impl Send for Stretch {}

impl Stretch {
    /// Allocates a stretcher with analysis windows of `block` frames every `interval` frames.
    ///
    /// # Panics
    /// If the sizes are not positive or `interval` is longer than `block`.
    pub fn new(block: usize, interval: usize) -> Self {
        assert!(interval > 0 && interval <= block && block <= MAX_FRAMES);
        // SAFETY: plain values in range; C++ returns a new object or ends the process when out of
        // memory, as Rust's own allocator does.
        let raw = unsafe { lumindeck_stretch_new(block as c_int, interval as c_int) };
        #[allow(clippy::expect_used)]
        let raw = NonNull::new(raw).expect("C++ new never returns null");
        // SAFETY: `raw` was just created.
        let (input, output) = unsafe {
            (
                lumindeck_stretch_input_latency(raw.as_ptr()),
                lumindeck_stretch_output_latency(raw.as_ptr()),
            )
        };
        Self {
            raw,
            input_latency: input.max(0) as usize,
            output_latency: output.max(0) as usize,
            window: block + interval,
        }
    }

    /// How far ahead of the sound being made the input must run, in input frames.
    pub fn input_latency(&self) -> usize {
        self.input_latency
    }

    /// How late the sound comes out, in output frames.
    pub fn output_latency(&self) -> usize {
        self.output_latency
    }

    /// Input history that [`seek`](Self::seek) uses, in frames.
    pub fn window(&self) -> usize {
        self.window
    }

    /// Forgets all audio.
    pub fn reset(&mut self) {
        // SAFETY: `raw` is valid for the life of `self`.
        unsafe { lumindeck_stretch_reset(self.raw.as_ptr()) }
    }

    /// Fills the history with interleaved audio that ends where the next input will start.
    pub fn seek(&mut self, input: &[f32], rate: f64) {
        // SAFETY: the pointer and frame count describe `input`, which C++ only reads.
        unsafe {
            lumindeck_stretch_seek(self.raw.as_ptr(), input.as_ptr(), frames(input), rate);
        }
    }

    /// Consumes interleaved `input` and fills `output`. The ratio of the lengths is the speed.
    pub fn process(&mut self, input: &[f32], output: &mut [f32]) {
        // SAFETY: pointers and frame counts describe the two slices, which cannot overlap.
        unsafe {
            lumindeck_stretch_process(
                self.raw.as_ptr(),
                input.as_ptr(),
                frames(input),
                output.as_mut_ptr(),
                frames(output),
            );
        }
    }
}

impl Drop for Stretch {
    fn drop(&mut self) {
        // SAFETY: created by `lumindeck_stretch_new` and freed only here.
        unsafe { lumindeck_stretch_free(self.raw.as_ptr()) }
    }
}

/// C++ heap allocations made by this thread so far.
#[cfg(feature = "count-allocs")]
pub fn cpp_allocations() -> usize {
    // SAFETY: reads a thread-local counter.
    unsafe { lumindeck_stretch_allocations() }
}
