//! Signal processing for the mixer. Everything here is pure: samples in, samples out.
//!
//! Constructors may allocate. Everything called per frame or per block follows the audio thread
//! rules: no allocation, no locks, no I/O, no panics.

mod delay;
pub mod eq;
pub mod filter;
pub mod fx;
pub mod limiter;
mod ramp;
mod section;
#[cfg(test)]
mod test_util;

pub use ramp::Ramp;

/// One stereo sample. Filters run in `f64` so low cutoffs stay accurate at high sample rates.
pub type Frame = [f64; 2];

/// Recursive filters decay into denormal numbers during silence, which are slow, and keep a NaN
/// for ever. Both become zero here.
fn tidy(state: &mut Frame) {
    for value in state {
        if !value.is_finite() || value.abs() < 1e-30 {
            *value = 0.0;
        }
    }
}
