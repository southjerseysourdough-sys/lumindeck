#![allow(clippy::unwrap_used, clippy::expect_used, clippy::panic)]

use std::io::Cursor;
use std::path::Path;

use image::{ImageFormat, Rgb, RgbImage};
use lofty::config::WriteOptions;
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::*;
use lofty::tag::{Tag, TagType};
use lumindeck_library::Library;

const RED: Rgb<u8> = Rgb([200, 30, 30]);
const BLUE: Rgb<u8> = Rgb([30, 30, 200]);

fn wav(path: &Path) {
    let spec = hound::WavSpec {
        channels: 1,
        sample_rate: 8_000,
        bits_per_sample: 16,
        sample_format: hound::SampleFormat::Int,
    };
    let mut writer = hound::WavWriter::create(path, spec).unwrap();
    writer.write_sample(0i16).unwrap();
    writer.finalize().unwrap();
}

fn png(color: Rgb<u8>) -> Vec<u8> {
    let mut data = Cursor::new(Vec::new());
    RgbImage::from_pixel(600, 300, color)
        .write_to(&mut data, ImageFormat::Png)
        .unwrap();
    data.into_inner()
}

fn tag(path: &Path, pictures: &[(PictureType, Vec<u8>)]) {
    let mut tag = Tag::new(TagType::Id3v2);
    tag.set_title("A".into());
    for (kind, data) in pictures {
        let picture = Picture::unchecked(data.clone())
            .pic_type(*kind)
            .mime_type(MimeType::Png);
        tag.push_picture(picture.build());
    }
    tag.save_to_path(path, WriteOptions::default()).unwrap();
}

fn assert_color(jpeg: &[u8], wanted: Rgb<u8>) {
    let image = image::load_from_memory_with_format(jpeg, ImageFormat::Jpeg).unwrap();
    assert_eq!((image.width(), image.height()), (112, 56));
    let found = image.into_rgb8().get_pixel(50, 25).0;
    let near = found.iter().zip(wanted.0).all(|(a, b)| a.abs_diff(b) < 12);
    assert!(near, "{found:?} is not {wanted:?}");
}

#[test]
fn the_front_cover_is_kept_small_until_the_file_changes() {
    let folder = std::env::temp_dir().join(format!("lumindeck-covers-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&folder);
    std::fs::create_dir_all(&folder).unwrap();
    let path = folder.join("a.wav");
    let db = folder.join("library.db");
    let library = Library::open(&db).unwrap();
    assert_eq!(library.cover(&path).unwrap(), None);

    wav(&path);
    assert_eq!(library.cover(&path).unwrap(), None);
    tag(
        &path,
        &[
            (PictureType::Artist, png(BLUE)),
            (PictureType::CoverFront, png(RED)),
        ],
    );
    let red = library.cover(&path).unwrap().unwrap();
    assert_color(&red, RED);

    // The second time it comes from the library, not from the file.
    let raw = rusqlite::Connection::open(&db).unwrap();
    raw.execute("UPDATE covers SET jpeg = x'01'", []).unwrap();
    assert_eq!(library.cover(&path).unwrap(), Some(vec![1]));

    wav(&path);
    tag(&path, &[(PictureType::Artist, png(BLUE))]);
    assert_color(&library.cover(&path).unwrap().unwrap(), BLUE);
    wav(&path);
    tag(
        &path,
        &[(PictureType::CoverFront, b"not a picture".to_vec())],
    );
    assert_eq!(library.cover(&path).unwrap(), None);

    drop((library, raw));
    let _ = std::fs::remove_dir_all(&folder);
}
