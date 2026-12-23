//! Works tracks out in the background while they decode, or recalls what was found last time.

use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use lumindeck_analysis::{Bin, Facts, Listener, WaveformBuilder};
use lumindeck_engine::{TrackBuffer, hear_track};
use lumindeck_library::{Library, Stamp};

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

/// Where the analysis of one file is kept.
struct Shelf {
    library: Arc<Library>,
    path: PathBuf,
    stamp: Stamp,
}

impl Shelf {
    fn new(library: &Arc<Library>, path: &Path) -> Option<Self> {
        Some(Self {
            library: Arc::clone(library),
            path: path.into(),
            stamp: Stamp::of(path)?,
        })
    }

    /// Shows the saved analysis, if there is one. A library that cannot be read only means that
    /// the work is done again.
    fn recall(&self, result: &TrackAnalysis) -> bool {
        let saved = self.library.analysis(&self.path, self.stamp);
        let Some(saved) = saved.inspect_err(report).ok().flatten() else {
            return false;
        };
        let Ok(mut bins) = result.bins.lock() else {
            return false;
        };
        *bins = saved.bins;
        drop(bins);
        result.complete.store(true, Ordering::Release);
        let _ = result.facts.set(saved.facts);
        true
    }

    fn keep(&self, result: &TrackAnalysis, facts: &Facts) {
        // The file was replaced while it was being read, so this is not what it holds now.
        if Stamp::of(&self.path) != Some(self.stamp) {
            return;
        }
        // Copied, so that the page is not kept waiting for the disk.
        let Ok(bins) = result.bins.lock().map(|bins| bins.clone()) else {
            return;
        };
        let _ = self
            .library
            .save_analysis(&self.path, self.stamp, &bins, facts)
            .inspect_err(report);
    }
}

/// Lets the engine keep the track in time with others.
fn hand_over(facts: &Facts, buffer: &TrackBuffer) {
    if let Some(tempo) = &facts.tempo {
        buffer.set_beats(&tempo.beats);
    }
}

fn report(error: &lumindeck_library::LibraryError) {
    eprintln!("Track analysis: {error}");
}

/// Starts working on `buffer`, the audio of the file at `path`, on its own thread: first the
/// waveform, which keeps up with the decoder, then tempo and key. A file that `library` knows is
/// not worked out again.
pub fn start(
    buffer: &Arc<TrackBuffer>,
    path: &Path,
    library: Option<&Arc<Library>>,
) -> Result<Arc<TrackAnalysis>, String> {
    let waveform = Arc::new(TrackAnalysis::default());
    let (buffer, result) = (Arc::clone(buffer), Arc::clone(&waveform));
    let shelf = library.and_then(|library| Shelf::new(library, path));
    std::thread::Builder::new()
        .name("lumindeck-analysis".into())
        .spawn(move || {
            if shelf.as_ref().is_some_and(|shelf| shelf.recall(&result)) {
                if let Some(facts) = result.facts.get() {
                    hand_over(facts, &buffer);
                }
                return;
            }
            let listener = draw(&buffer, &result);
            // Only a whole track is worth remembering.
            let whole = listener.is_some() && !buffer.has_failed();
            result.complete.store(true, Ordering::Release);
            // Let go of the track: it may be ejected while its tempo is worked out.
            let track = Arc::downgrade(&buffer);
            drop(buffer);
            // A fault in here must not leave the deck waiting for an answer.
            let facts =
                std::panic::catch_unwind(|| listener.map(Listener::analyse).unwrap_or_default());
            let worked = facts.is_ok();
            let facts = result.facts.get_or_init(|| facts.unwrap_or_default());
            if let Some(track) = track.upgrade() {
                hand_over(facts, &track);
            }
            if let Some(shelf) = shelf.filter(|_| whole && worked) {
                shelf.keep(&result, facts);
            }
        })
        .map_err(|e| format!("Could not start the analysis: {e}"))?;
    Ok(waveform)
}

/// Works a file out on the calling thread, without a deck. `None` if it cannot be read to its end.
pub fn of_file(path: &Path) -> Option<(Vec<Bin>, Facts)> {
    let mut work = None;
    let mut bins = Vec::new();
    let whole = hear_track(path, |rate| {
        let (builder, listener) = work.insert((WaveformBuilder::new(rate), Listener::new(rate)));
        |piece: &[f32]| {
            let frames = piece.as_chunks::<2>().0.iter().copied();
            builder.push(frames.clone(), &mut bins);
            listener.push(frames);
        }
    });
    let (builder, listener) = work.filter(|_| whole.unwrap_or(false))?;
    builder.finish(&mut bins);
    Some((bins, listener.analyse()))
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
        let waveform = start(&buffer, Path::new(""), None).unwrap();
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
    fn a_known_file_is_recalled_until_it_changes_and_a_broken_one_is_not_kept() {
        let folder = std::env::temp_dir().join(format!("lumindeck-recall-{}", std::process::id()));
        let library = Arc::new(Library::open(&folder.join("library.db")).unwrap());
        let path = folder.join("track.wav");
        std::fs::write(&path, "one").unwrap();
        let begin = || {
            let buffer = Arc::new(TrackBuffer::new(48_000, 0));
            let analysis = start(&buffer, &path, Some(&library)).unwrap();
            (TrackWriter::new(buffer), analysis)
        };
        let saved = || {
            let stamp = Stamp::of(&path).unwrap();
            library.analysis(&path, stamp).unwrap()
        };

        let (mut writer, analysis) = begin();
        writer.push_interleaved(&vec![0.5; 48_000 * 2]);
        writer.fail();
        wait_for(|| analysis.facts().is_some());
        std::thread::sleep(WAIT * 10);
        assert_eq!(saved(), None);

        let (mut writer, first) = begin();
        writer.push_interleaved(&vec![0.5; 48_000 * 2]);
        writer.finish();
        wait_for(|| saved().is_some());

        // Nothing is decoded this time, yet everything is there.
        let (unused, again) = begin();
        wait_for(|| again.facts().is_some());
        assert_eq!(again.bytes(0), first.bytes(0));
        assert_eq!(again.facts(), first.facts());

        std::fs::write(&path, "another").unwrap();
        let (empty, changed) = begin();
        std::thread::sleep(WAIT * 10);
        assert_eq!(changed.bytes(0).unwrap(), [0]);
        // The file of the library can only go once the threads that use it have ended.
        drop((unused, empty));
        wait_for(|| Arc::strong_count(&library) == 1);
        drop(library);
        std::fs::remove_dir_all(&folder).unwrap();
    }

    #[test]
    fn a_cancelled_track_ends_the_work() {
        let buffer = Arc::new(TrackBuffer::new(48_000, 0));
        let waveform = start(&buffer, Path::new(""), None).unwrap();
        buffer.cancel();
        wait_for(|| waveform.facts().is_some());
    }
}
