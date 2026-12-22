//! Works tracks out in the background while they decode.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use lumindeck_analysis::{Bin, WaveformBuilder};
use lumindeck_engine::TrackBuffer;

/// How often to look for newly decoded audio.
const WAIT: Duration = Duration::from_millis(10);
/// Frames summarised before the result is made visible, so the picture grows smoothly.
const PIECE: usize = 1 << 16;

/// A track's waveform, growing until the track is decoded.
#[derive(Debug, Default)]
pub struct Waveform {
    bins: Mutex<Vec<Bin>>,
    complete: AtomicBool,
}

impl Waveform {
    /// One byte that is 1 when nothing more will follow, then the bins from `from` on.
    pub fn bytes(&self, from: usize) -> Result<Vec<u8>, String> {
        // Read first: bins added after it only mean one more request.
        let complete = self.complete.load(Ordering::Acquire);
        let bins = self
            .bins
            .lock()
            .map_err(|_| "The waveform could not be made")?;
        let new = bins.get(from..).unwrap_or_default().as_flattened();
        let mut bytes = Vec::with_capacity(1 + new.len());
        bytes.push(u8::from(complete));
        bytes.extend_from_slice(new);
        Ok(bytes)
    }
}

/// Starts summarising `buffer` on its own thread, which ends with the track or when it is
/// cancelled.
pub fn start(buffer: &Arc<TrackBuffer>) -> Result<Arc<Waveform>, String> {
    let waveform = Arc::new(Waveform::default());
    let (buffer, result) = (Arc::clone(buffer), Arc::clone(&waveform));
    std::thread::Builder::new()
        .name("lumindeck-analysis".into())
        .spawn(move || {
            run(&buffer, &result);
            result.complete.store(true, Ordering::Release);
        })
        .map_err(|e| format!("Could not start the analysis: {e}"))?;
    Ok(waveform)
}

fn run(buffer: &TrackBuffer, result: &Waveform) {
    let mut builder = WaveformBuilder::new(buffer.sample_rate());
    let mut made = Vec::new();
    let mut at = 0;
    let publish = |made: &mut Vec<Bin>| {
        if let Ok(mut bins) = result.bins.lock() {
            bins.append(made);
        }
    };
    while !buffer.is_cancelled() {
        // Read before the length: what is ready after "complete" is all there will be.
        let complete = buffer.is_complete();
        let ready = buffer.frames_ready();
        if at < ready {
            let end = ready.min(at + PIECE);
            builder.push(
                (at..end).map(|i| buffer.frame(i as isize, ready)),
                &mut made,
            );
            publish(&mut made);
            at = end;
        } else if complete {
            builder.finish(&mut made);
            publish(&mut made);
            return;
        } else {
            std::thread::sleep(WAIT);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lumindeck_engine::track::TrackWriter;

    fn wait_for(done: impl Fn() -> bool) {
        for _ in 0..500 {
            if done() {
                return;
            }
            std::thread::sleep(WAIT);
        }
        assert!(done(), "nothing happened for five seconds");
    }

    #[test]
    fn the_waveform_grows_with_the_track_and_can_be_fetched_in_parts() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let mut writer = TrackWriter::new(Arc::clone(&buffer));
        let waveform = start(&buffer).unwrap();
        writer.push_interleaved(&vec![0.5; 48_000 * 2 * 2]);
        // One whole chunk is out: 65536 frames are 273 bins.
        wait_for(|| waveform.bytes(0).unwrap().len() == 1 + 273 * 3);
        assert_eq!(waveform.bytes(0).unwrap()[0], 0);

        writer.finish();
        wait_for(|| waveform.bytes(0).unwrap()[0] == 1);
        let all = waveform.bytes(0).unwrap();
        assert_eq!(all.len(), 1 + 400 * 3);
        assert_eq!(waveform.bytes(273).unwrap()[1..], all[1 + 273 * 3..]);
        assert_eq!(waveform.bytes(9_999).unwrap(), [1]);
    }

    #[test]
    fn a_cancelled_track_ends_the_work() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let waveform = start(&buffer).unwrap();
        buffer.cancel();
        wait_for(|| waveform.bytes(0).unwrap()[0] == 1);
    }
}
