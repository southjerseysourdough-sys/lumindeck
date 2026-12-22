//! Works tracks out in the background while they decode.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use lumindeck_analysis::{Bin, Facts, Listener, WaveformBuilder};
use lumindeck_engine::TrackBuffer;

/// How often to look for newly decoded audio.
const WAIT: Duration = Duration::from_millis(10);
/// Frames summarised before the result is made visible, so the picture grows smoothly.
const PIECE: usize = 1 << 16;

/// What is known about a track so far.
#[derive(Debug, Default)]
pub struct TrackAnalysis {
    /// The waveform, growing until the track is decoded.
    bins: Mutex<Vec<Bin>>,
    complete: AtomicBool,
    /// Tempo and key, which need the whole track. Empty until they are worked out.
    facts: OnceLock<Facts>,
}

impl TrackAnalysis {
    /// `None` while the track is still being worked on.
    pub fn facts(&self) -> Option<&Facts> {
        self.facts.get()
    }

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

/// Starts working on `buffer` on its own thread: first the waveform, which keeps up with the
/// decoder, then tempo and key.
pub fn start(buffer: &Arc<TrackBuffer>) -> Result<Arc<TrackAnalysis>, String> {
    let waveform = Arc::new(TrackAnalysis::default());
    let (buffer, result) = (Arc::clone(buffer), Arc::clone(&waveform));
    std::thread::Builder::new()
        .name("lumindeck-analysis".into())
        .spawn(move || {
            let listener = draw(&buffer, &result);
            result.complete.store(true, Ordering::Release);
            // Let go of the track: it may be ejected while its tempo is worked out.
            drop(buffer);
            // A fault in here must not leave the deck waiting for an answer.
            let facts =
                std::panic::catch_unwind(|| listener.map(Listener::analyse).unwrap_or_default());
            let _ = result.facts.set(facts.unwrap_or_default());
        })
        .map_err(|e| format!("Could not start the analysis: {e}"))?;
    Ok(waveform)
}

/// Draws the waveform and returns the track for the rest, or `None` if it was cancelled.
fn draw(buffer: &TrackBuffer, result: &TrackAnalysis) -> Option<Listener> {
    let mut builder = WaveformBuilder::new(buffer.sample_rate());
    let mut listener = Listener::new(buffer.sample_rate());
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
            let frames = (at..end).map(|i| buffer.frame(i as isize, ready));
            builder.push(frames.clone(), &mut made);
            listener.push(frames);
            publish(&mut made);
            at = end;
        } else if complete {
            builder.finish(&mut made);
            publish(&mut made);
            return Some(listener);
        } else {
            std::thread::sleep(WAIT);
        }
    }
    None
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
        // A constant has neither beat nor key, and the deck is told so.
        wait_for(|| waveform.facts().is_some());
        let facts = waveform.facts().unwrap();
        assert!(facts.tempo.is_none() && facts.key.is_none());
    }

    #[test]
    fn a_cancelled_track_ends_the_work() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let waveform = start(&buffer).unwrap();
        buffer.cancel();
        wait_for(|| waveform.facts().is_some());
    }
}
