//! Encoder padding of MP4 audio. AAC encoders put a run-in before the first real sample and fill
//! the last packet up. The file says how much, in its edit list or in the tag iTunes writes, but
//! symphonia does not apply it. Untrimmed, a track starts 23 to 48 ms late.

use std::io::{Read, Seek, SeekFrom};

/// Cover art lives in the header too, so it can be large. Anything beyond this is not a song.
const MAX_HEADER_BYTES: u64 = 256 << 20;

/// The real audio inside a decoded track, in frames.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Span {
    pub start: u64,
    /// `None` when the file does not say where the audio ends.
    pub end: Option<u64>,
}

/// Reads the span of the first audio track. `None` when the file is no MP4 or states no padding.
pub(crate) fn audio_span(file: &mut (impl Read + Seek), sample_rate: u32) -> Option<Span> {
    let moov = header(file)?;
    itunes_span(&moov).or_else(|| edit_span(&moov, sample_rate))
}

/// The contents of the `moov` box.
fn header(file: &mut (impl Read + Seek)) -> Option<Vec<u8>> {
    let mut at = 0u64;
    loop {
        file.seek(SeekFrom::Start(at)).ok()?;
        let mut head = [0; 8];
        file.read_exact(&mut head).ok()?;
        let kind = head[4..].first_chunk::<4>()?;
        if at == 0 && kind != b"ftyp" {
            return None;
        }
        let mut head_len = 8;
        let mut size = u64::from(be32(&head, 0)?);
        if size == 1 {
            let mut long = [0; 8];
            file.read_exact(&mut long).ok()?;
            size = u64::from_be_bytes(long);
            head_len = 16;
        }
        if kind == b"moov" {
            let body = size.checked_sub(head_len)?;
            if body > MAX_HEADER_BYTES {
                return None;
            }
            // `take` instead of a buffer of the stated size: a damaged file can state anything.
            let mut moov = Vec::new();
            file.take(body).read_to_end(&mut moov).ok()?;
            return Some(moov);
        }
        // Size 0 means "to the end of the file", so nothing follows.
        if size < head_len {
            return None;
        }
        at = at.checked_add(size)?;
    }
}

fn be32(bytes: &[u8], at: usize) -> Option<u32> {
    let word = bytes.get(at..)?.first_chunk::<4>()?;
    Some(u32::from_be_bytes(*word))
}

fn be64(bytes: &[u8], at: usize) -> Option<u64> {
    let word = bytes.get(at..)?.first_chunk::<8>()?;
    Some(u64::from_be_bytes(*word))
}

/// The boxes directly inside `parent`, as (kind, contents).
fn boxes(mut parent: &[u8]) -> impl Iterator<Item = ([u8; 4], &[u8])> {
    std::iter::from_fn(move || {
        let size = be32(parent, 0)? as usize;
        let kind = *parent.get(4..)?.first_chunk::<4>()?;
        let body = parent.get(8..size)?;
        parent = &parent[size..];
        Some((kind, body))
    })
}

fn child<'a>(parent: &'a [u8], kind: &[u8; 4]) -> Option<&'a [u8]> {
    boxes(parent).find(|(k, _)| k == kind).map(|(_, body)| body)
}

/// Ticks per second from an `mvhd` or `mdhd` box.
fn timescale(header: &[u8]) -> Option<u64> {
    let at = if *header.first()? == 1 { 20 } else { 12 };
    be32(header, at).map(u64::from).filter(|&t| t > 0)
}

fn edit_span(moov: &[u8], sample_rate: u32) -> Option<Span> {
    let movie_scale = timescale(child(moov, b"mvhd")?)?;
    let track = boxes(moov)
        .filter(|(kind, _)| kind == b"trak")
        .map(|(_, track)| track)
        .find(|track| {
            child(track, b"mdia")
                .and_then(|mdia| child(mdia, b"hdlr"))
                .and_then(|hdlr| hdlr.get(8..12))
                == Some(b"soun")
        })?;
    let media_scale = timescale(child(child(track, b"mdia")?, b"mdhd")?)?;
    let list = child(child(track, b"edts")?, b"elst")?;
    let long = *list.first()? == 1;
    let count = be32(list, 4)? as usize;
    let frames = |ticks: u64, scale: u64| {
        u64::try_from(u128::from(ticks) * u128::from(sample_rate) / u128::from(scale)).ok()
    };

    let mut edit = None;
    for i in 0..count {
        let (length, time) = if long {
            let at = 8 + i.checked_mul(20)?;
            (be64(list, at)?, be64(list, at + 8)?.cast_signed())
        } else {
            let at = 8 + i.checked_mul(12)?;
            let time = be32(list, at + 4)?.cast_signed();
            (u64::from(be32(list, at)?), i64::from(time))
        };
        // Negative is an empty edit: a wait before the audio, used to line it up with video.
        let Ok(time) = u64::try_from(time) else {
            continue;
        };
        // More than one piece is an edited movie, not encoder padding. Play it whole.
        if edit.replace((length, time)).is_some() {
            return None;
        }
    }
    let (length, time) = edit?;
    let start = frames(time, media_scale)?;
    // The movie clock often only counts milliseconds; one tick more keeps the last samples.
    let slack = u64::from(movie_scale < u64::from(sample_rate));
    let end = match length {
        0 => None,
        _ => Some(start.checked_add(frames(length.checked_add(slack)?, movie_scale)?)?),
    };
    Some(Span { start, end })
}

/// The `iTunSMPB` tag: hex numbers for a reserved field, run-in, padding and real length.
fn itunes_span(moov: &[u8]) -> Option<Span> {
    let list = child(child(moov, b"udta")?, b"meta")?;
    // `meta` starts with a version word.
    let list = child(list.get(4..)?, b"ilst")?;
    let tag = boxes(list)
        .filter(|(kind, _)| kind == b"----")
        .map(|(_, tag)| tag)
        .find(|tag| child(tag, b"name").and_then(|name| name.get(4..)) == Some(b"iTunSMPB"))?;
    let text = std::str::from_utf8(child(tag, b"data")?.get(8..)?).ok()?;
    let mut numbers = text
        .split_ascii_whitespace()
        .map(|n| u64::from_str_radix(n, 16).ok());
    let start = numbers.nth(1)??;
    let length = numbers.nth(1)??;
    (length > 0).then_some(Span {
        start,
        end: Some(start.checked_add(length)?),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn boxed(kind: &[u8; 4], body: &[u8]) -> Vec<u8> {
        let mut out = (body.len() as u32 + 8).to_be_bytes().to_vec();
        out.extend(kind);
        out.extend(body);
        out
    }

    fn words(words: &[u32]) -> Vec<u8> {
        words.iter().flat_map(|w| w.to_be_bytes()).collect()
    }

    fn track(handler: &[u8; 4], edits: &[u32]) -> Vec<u8> {
        let mut hdlr = words(&[0, 0]);
        hdlr.extend(handler);
        let mdhd = boxed(b"mdhd", &words(&[0, 0, 0, 44_100, 0]));
        let mdia = boxed(b"mdia", &[mdhd, boxed(b"hdlr", &hdlr)].concat());
        let elst = [words(&[0, edits.len() as u32 / 3]), words(edits)].concat();
        let edts = boxed(b"edts", &boxed(b"elst", &elst));
        boxed(b"trak", &[mdia, edts].concat())
    }

    fn file(parts: &[Vec<u8>]) -> Vec<u8> {
        timed_file(1_000, parts)
    }

    fn timed_file(movie_scale: u32, parts: &[Vec<u8>]) -> Vec<u8> {
        let mvhd = boxed(b"mvhd", &words(&[0, 0, 0, movie_scale, 0]));
        let moov = boxed(b"moov", &[mvhd, parts.concat()].concat());
        // Audio data first, as most encoders write it.
        [
            boxed(b"ftyp", b"M4A "),
            boxed(b"mdat", &[7; 100]),
            moov,
            boxed(b"free", &[]),
        ]
        .concat()
    }

    fn itunes(text: &str) -> Vec<u8> {
        let name = boxed(b"name", b"\0\0\0\0iTunSMPB");
        let data = boxed(b"data", &[&[0; 8], text.as_bytes()].concat());
        let ilst = boxed(b"ilst", &boxed(b"----", &[name, data].concat()));
        boxed(b"udta", &boxed(b"meta", &[words(&[0]), ilst].concat()))
    }

    fn span(file: &[u8]) -> Option<Span> {
        audio_span(&mut Cursor::new(file), 44_100)
    }

    #[test]
    fn the_edit_list_of_the_audio_track_gives_the_span() {
        let video = track(b"vide", &[5_000, 99, 0]);
        let audio = track(b"soun", &[2_000, 1_024, 0x1_0000]);
        let found = span(&file(&[video, audio])).unwrap();
        assert_eq!(found.start, 1_024);
        // 2000 ms and one millisecond of slack.
        assert_eq!(found.end, Some(1_024 + 88_244));
        // An empty edit in front does not count; a second piece means it is no padding.
        let waiting = track(b"soun", &[40, u32::MAX, 0, 2_000, 1_024, 0]);
        assert_eq!(span(&file(&[waiting])), Some(found));
        let cut = track(b"soun", &[500, 1_024, 0, 500, 40_000, 0]);
        assert_eq!(span(&file(&[cut])), None);
    }

    #[test]
    fn a_clock_that_counts_samples_gives_the_exact_length() {
        let audio = track(b"soun", &[88_200, 1_024, 0]);
        let wanted = Span {
            start: 1_024,
            end: Some(1_024 + 88_200),
        };
        assert_eq!(span(&timed_file(44_100, &[audio])), Some(wanted));
    }

    #[test]
    fn the_itunes_tag_is_exact_and_wins() {
        let tag = itunes(" 00000000 00000840 000001CA 0000000000015888 00000000");
        let audio = track(b"soun", &[2_000, 1_024, 0]);
        let wanted = Span {
            start: 2_112,
            end: Some(2_112 + 88_200),
        };
        assert_eq!(span(&file(&[audio, tag])), Some(wanted));
    }

    #[test]
    fn damaged_files_never_panic() {
        let tag = itunes(" 00000000 00000840 000001CA 0000000000015888");
        let good = file(&[track(b"soun", &[2_000, 1_024, 0]), tag]);
        for len in 0..good.len() {
            span(&good[..len]);
        }
        for at in 0..good.len() {
            for value in [0, 1, 0x7f, 0xff] {
                let mut bad = good.clone();
                bad[at] = value;
                span(&bad);
            }
        }
        assert_eq!(span(b"RIFF....WAVE"), None);
    }
}
