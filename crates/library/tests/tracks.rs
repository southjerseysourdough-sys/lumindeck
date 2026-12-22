#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

mod common;

use std::path::{Path, PathBuf};

use lofty::config::WriteOptions;
use lofty::prelude::*;
use lofty::tag::{Tag, TagType};
use lumindeck_analysis::{Facts, Key, Tempo};
use lumindeck_library::{
    HotCue, Library, LibraryError, LocalFolder, PREPARE, Scan, Stamp, Tags, Track,
};

struct Place(PathBuf);

impl Place {
    fn new(name: &str) -> Self {
        let place =
            std::env::temp_dir().join(format!("lumindeck-tracks-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&place);
        std::fs::create_dir_all(place.join("music/sub")).unwrap();
        Self(place)
    }

    fn library(&self) -> Library {
        Library::open(&self.0.join("library.db")).unwrap()
    }

    fn music(&self) -> PathBuf {
        self.0.join("music")
    }

    fn wav(&self, name: &str, seconds: u32) -> PathBuf {
        let path = self.music().join(name);
        let spec = hound::WavSpec {
            channels: 1,
            sample_rate: 8_000,
            bits_per_sample: 16,
            sample_format: hound::SampleFormat::Int,
        };
        let mut writer = hound::WavWriter::create(&path, spec).unwrap();
        for _ in 0..seconds * 8_000 {
            writer.write_sample(0i16).unwrap();
        }
        writer.finalize().unwrap();
        path
    }
}

impl Drop for Place {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.0);
    }
}

fn scan(library: &Library, folder: &Path) -> Scan {
    library
        .scan(&LocalFolder(folder.into()), |_, _| ())
        .unwrap()
}

fn titles(library: &Library) -> Vec<String> {
    let mut titles: Vec<_> = library
        .tracks()
        .unwrap()
        .into_iter()
        .map(|t| t.tags.title)
        .collect();
    titles.sort();
    titles
}

fn tag(path: &Path, title: &str) {
    let mut tag = Tag::new(TagType::Id3v2);
    tag.set_title(title.into());
    tag.set_artist("Nina".into());
    tag.set_album("Night".into());
    tag.set_genre("House".into());
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

#[test]
fn a_folder_is_read_with_its_tags_and_only_once() {
    let place = Place::new("read");
    let library = place.library();
    let tagged = place.wav("tagged.wav", 2);
    tag(&tagged, "Blue");
    place.wav("sub/Kid Koala - Drunk Trumpet.WAV", 1);
    place.wav("sub/plain.wav", 1);
    std::fs::write(place.music().join("broken.mp3"), "not music").unwrap();
    std::fs::write(place.music().join("film.mp4"), "").unwrap();
    std::fs::write(place.music().join("cover.jpg"), "").unwrap();

    library.add_folder(&place.music()).unwrap();
    let mut heard = Vec::new();
    let source = LocalFolder(place.music());
    let first = library
        .scan(&source, |done, all| heard.push((done, all)))
        .unwrap();
    assert_eq!(first.read, 4);
    assert_eq!(heard, [(0, 4), (4, 4)]);
    assert_eq!(
        titles(&library),
        ["Blue", "Drunk Trumpet", "broken", "plain"]
    );

    let tracks = library.tracks().unwrap();
    let find = |title: &str| tracks.iter().find(|t| t.tags.title == title).unwrap();
    let wanted = Tags {
        title: "Blue".into(),
        artist: Some("Nina".into()),
        album: Some("Night".into()),
        genre: Some("House".into()),
        seconds: Some(2.0),
    };
    assert_eq!(find("Blue").tags, wanted);
    assert_eq!(
        find("Drunk Trumpet").tags.artist.as_deref(),
        Some("Kid Koala")
    );
    assert_eq!(find("plain").tags.artist, None);

    assert_eq!(scan(&library, &place.music()), Scan::default());
    tag(&tagged, "Green");
    assert_eq!(scan(&library, &place.music()).read, 1);
    let again = library.tracks().unwrap();
    let green = again.iter().find(|t| t.tags.title == "Green").unwrap();
    assert_eq!(
        (green.id, green.added),
        (find("Blue").id, find("Blue").added)
    );
}

#[test]
fn a_deleted_file_is_hidden_and_comes_back_as_the_same_track() {
    let place = Place::new("gone");
    let library = place.library();
    let path = place.wav("sub/a.wav", 1);
    place.wav("b.wav", 1);
    library.add_folder(&place.music()).unwrap();
    scan(&library, &place.music());
    let id = |tracks: Vec<Track>| tracks.iter().find(|t| t.tags.title == "a").map(|t| t.id);
    let before = id(library.tracks().unwrap());

    std::fs::remove_file(&path).unwrap();
    assert_eq!(scan(&library, &place.music()).gone, 1);
    assert_eq!(titles(&library), ["b"]);
    assert_eq!(scan(&library, &place.music()).gone, 0);
    place.wav("sub/a.wav", 1);
    scan(&library, &place.music());
    assert_eq!(id(library.tracks().unwrap()), before);

    // A drive that is not plugged in says nothing about the tracks on it.
    std::fs::rename(place.music(), place.0.join("away")).unwrap();
    let away = scan(&library, &place.music());
    assert_eq!((away.gone, away.unread), (0, 1));
    assert_eq!(titles(&library), ["a", "b"]);
}

#[test]
fn folders_do_not_overlap_and_take_their_tracks_with_them() {
    let place = Place::new("folders");
    let library = place.library();
    place.wav("a.wav", 1);
    place.wav("sub/b.wav", 1);
    // Only looks like it is inside.
    std::fs::create_dir_all(place.0.join("music 2")).unwrap();
    place.wav("../music 2/c.wav", 1);
    let (outer, inner, other) = (
        place.music(),
        place.music().join("sub"),
        place.0.join("music 2"),
    );

    library.add_folder(&inner).unwrap();
    library.add_folder(&other).unwrap();
    scan(&library, &inner);
    scan(&library, &other);
    library.add_folder(&outer).unwrap();
    scan(&library, &outer);
    assert_eq!(library.folders().unwrap().len(), 2);
    assert_eq!(titles(&library), ["a", "b", "c"]);
    assert!(matches!(library.add_folder(&inner), Err(LibraryError::Known(p)) if p == outer));

    library.remove_folder(&outer).unwrap();
    assert_eq!(titles(&library), ["c"]);
    // A scan that was still running brings nothing back.
    assert_eq!(scan(&library, &outer).read, 0);
    assert_eq!(titles(&library), ["c"]);
}

#[test]
fn tempo_and_key_show_until_the_file_changes() {
    let place = Place::new("facts");
    let library = place.library();
    let path = place.wav("a.wav", 1);
    library.add_folder(&place.music()).unwrap();
    scan(&library, &place.music());
    let facts = Facts {
        tempo: Some(Tempo {
            bpm: 124.0,
            beats: vec![0.0, 0.5],
            first_bar: 0,
        }),
        key: Some(Key {
            tonic: 9,
            minor: true,
        }),
        loudness: None,
    };
    let stamp = Stamp::of(&path).unwrap();
    assert_eq!(library.unanalysed().unwrap(), [(path.clone(), stamp)]);
    library
        .save_analysis(&path, stamp, &[[1, 2, 3]], &facts)
        .unwrap();
    assert_eq!(library.unanalysed().unwrap(), []);
    let track = library.tracks().unwrap().remove(0);
    assert_eq!((track.bpm, track.key), (Some(124.0), facts.key));

    tag(&path, "New");
    scan(&library, &place.music());
    let track = library.tracks().unwrap().remove(0);
    assert_eq!((track.bpm, track.key), (None, None));
    assert_eq!(library.unanalysed().unwrap().len(), 1);
}

/// A file made by 0.4.0 has the first three steps.
#[test]
fn a_file_from_0_4_0_keeps_its_cues_and_analysis_and_gains_folders() {
    let place = Place::new("old");
    let path = place.wav("a.wav", 1);
    let stamp = Stamp::of(&path).unwrap();
    let cue = HotCue {
        seconds: 0.5,
        end: None,
    };
    let library = place.library();
    library.set_hot_cue(&path, 0, Some(cue)).unwrap();
    library
        .save_analysis(&path, stamp, &[[1, 2, 3]], &Facts::default())
        .unwrap();
    drop(library);
    common::go_back(&place.0.join("library.db"), 3);

    let library = place.library();
    assert_eq!(library.hot_cues(&path).unwrap()[0], Some(cue));
    assert!(library.analysis(&path, stamp).unwrap().is_some());
    library.add_folder(&place.music()).unwrap();
    assert_eq!(scan(&library, &place.music()).read, 1);
    assert_eq!(titles(&library), ["a"]);
}

#[test]
fn stars_outlive_changes_to_the_file_and_the_folder() {
    let place = Place::new("stars");
    let library = place.library();
    let music = place.music();
    library.add_folder(&music).unwrap();
    let (a, b) = (place.wav("a.wav", 1), place.wav("b.wav", 1));
    scan(&library, &music);
    let stars = || -> Vec<u8> { library.tracks().unwrap().iter().map(|t| t.stars).collect() };
    assert_eq!(stars(), [0, 0]);
    library.rate(&a, 4).unwrap();
    library.rate(&b, 2).unwrap();
    library.rate(&b, 5).unwrap();
    assert_eq!(stars(), [4, 5]);
    tag(&a, "New name");
    scan(&library, &music);
    assert_eq!(stars(), [4, 5]);
    library.rate(&b, 0).unwrap();
    library.remove_folder(&music).unwrap();
    library.add_folder(&music).unwrap();
    scan(&library, &music);
    assert_eq!(stars(), [4, 0]);
}

/// Everything a DJ can have done to a track.
fn work_on(library: &Library, path: &Path) {
    let cue = HotCue {
        seconds: 1.0,
        end: None,
    };
    library.set_hot_cue(path, 0, Some(cue)).unwrap();
    library.rate(path, 3).unwrap();
    library
        .fill_crate(PREPARE, &[path.to_str().unwrap().into()])
        .unwrap();
    library.add_play(path, "Old", None).unwrap();
    let stamp = Stamp::of(path).unwrap();
    let nothing = Facts {
        tempo: None,
        key: None,
        loudness: None,
    };
    library.save_analysis(path, stamp, &[], &nothing).unwrap();
}

fn assert_worked_on(library: &Library, path: &Path) {
    assert!(library.hot_cues(path).unwrap()[0].is_some());
    let name = path.to_str().unwrap();
    let track = library
        .tracks()
        .unwrap()
        .into_iter()
        .find(|t| t.path == name);
    assert_eq!(track.unwrap().stars, 3);
    assert_eq!(library.crates().unwrap()[0].paths, [name]);
    assert_eq!(library.plays().unwrap()[0].path, name);
    let stamp = Stamp::of(path).unwrap();
    assert!(library.analysis(path, stamp).unwrap().is_some());
}

#[test]
fn a_moved_or_renamed_file_keeps_everything() {
    let place = Place::new("moved");
    let library = place.library();
    let music = place.music();
    library.add_folder(&music).unwrap();
    let a = place.wav("a.wav", 1);
    scan(&library, &music);
    work_on(&library, &a);
    let before = library.tracks().unwrap().remove(0);

    // Renamed, and into another folder.
    let b = music.join("sub").join("b.wav");
    std::fs::rename(&a, &b).unwrap();
    let found = scan(&library, &music);
    assert_eq!((found.read, found.moved, found.gone), (1, 1, 0));
    assert_worked_on(&library, &b);
    let after = library.tracks().unwrap().remove(0);
    assert_eq!((after.id, after.added), (before.id, before.added));
    assert_eq!(after.tags.title, "b");

    // The whole folder, under a new name and after the old one was taken out.
    let elsewhere = place.0.join("elsewhere");
    std::fs::rename(&music, &elsewhere).unwrap();
    library.remove_folder(&music).unwrap();
    library.add_folder(&elsewhere).unwrap();
    assert_eq!(scan(&library, &elsewhere).moved, 1);
    assert_worked_on(&library, &elsewhere.join("sub").join("b.wav"));
}

#[test]
fn a_copy_takes_nothing_away_and_a_guess_is_not_made() {
    let place = Place::new("copied");
    let library = place.library();
    let music = place.music();
    library.add_folder(&music).unwrap();
    // Two stems of one song: as long as each other, and from the same moment.
    let (bass, drums) = (place.wav("bass.wav", 1), place.wav("drums.wav", 1));
    let when = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
    let date = |path: &Path| {
        let file = std::fs::File::options().write(true).open(path).unwrap();
        file.set_modified(when).unwrap();
    };
    date(&bass);
    date(&drums);
    scan(&library, &music);
    work_on(&library, &bass);

    let copy = music.join("sub/bass.wav");
    std::fs::copy(&bass, &copy).unwrap();
    date(&copy);
    assert_eq!(scan(&library, &music).moved, 0);
    assert_worked_on(&library, &bass);
    std::fs::remove_file(&copy).unwrap();
    scan(&library, &music);

    // Both renamed at once: nobody can tell which is which.
    std::fs::rename(&bass, music.join("1.wav")).unwrap();
    std::fs::rename(&drums, music.join("2.wav")).unwrap();
    assert_eq!(scan(&library, &music).moved, 0);
    // With their names they can be told apart.
    std::fs::rename(music.join("1.wav"), &bass).unwrap();
    std::fs::rename(music.join("2.wav"), &drums).unwrap();
    scan(&library, &music);
    std::fs::create_dir(music.join("stems")).unwrap();
    let there = music.join("stems").join("bass.wav");
    std::fs::rename(&bass, &there).unwrap();
    std::fs::rename(&drums, music.join("stems/drums.wav")).unwrap();
    assert_eq!(scan(&library, &music).moved, 2);
    assert_worked_on(&library, &there);
}
