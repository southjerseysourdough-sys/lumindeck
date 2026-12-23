//! Writes a FLAC file as the sound comes in, so its length does not matter.

use std::fs::File;
use std::io::{BufWriter, Seek, SeekFrom, Write};

use flacenc::bitsink::ByteSink;
use flacenc::component::{BitRepr, Stream, StreamInfo};
use flacenc::config::Encoder;
use flacenc::error::{Verified, Verify};
use flacenc::source::{Context, Fill, FrameBuf};

use crate::recording::RecordError;

/// Frames of sound that are packed together. The usual number for FLAC.
const BLOCK: usize = 4096;
/// The encoder takes no fewer. The end of a recording is filled up with silence to this.
const SHORTEST: usize = 64;
const BITS: usize = 24;

pub(crate) struct FlacWriter {
    file: BufWriter<File>,
    encoder: Verified<Encoder>,
    info: StreamInfo,
    /// Counts what has been written and makes the checksum over it.
    context: Context,
    block: Vec<i32>,
    blocks: usize,
    bytes: ByteSink,
    /// The smallest and the largest block, in bytes.
    sizes: Option<(usize, usize)>,
}

fn because(e: impl std::fmt::Display) -> RecordError {
    RecordError::Encode(e.to_string())
}

impl FlacWriter {
    pub(crate) fn new(file: File, rate: u32) -> Result<Self, RecordError> {
        let mut info = StreamInfo::new(rate as usize, 2, BITS).map_err(because)?;
        info.set_block_sizes(BLOCK, BLOCK).map_err(because)?;
        // Not known yet, which the format allows: a file that is cut off here can be played.
        info.set_frame_sizes(0, 0).map_err(because)?;
        let mut writer = Self {
            file: BufWriter::new(file),
            encoder: Encoder::default()
                .into_verified()
                .map_err(|(_, e)| because(e))?,
            info,
            context: Context::new(BITS, 2),
            block: Vec::with_capacity(BLOCK * 2),
            blocks: 0,
            bytes: ByteSink::new(),
            sizes: None,
        };
        writer.write_start()?;
        Ok(writer)
    }

    /// The mark of the format, and what is known about the sound.
    fn write_start(&mut self) -> Result<(), RecordError> {
        self.bytes.clear();
        Stream::with_stream_info(self.info.clone())
            .write(&mut self.bytes)
            .map_err(because)?;
        Ok(self.file.write_all(self.bytes.as_slice())?)
    }

    pub(crate) fn write(&mut self, frame: [i32; 2]) -> Result<(), RecordError> {
        self.block.extend(frame);
        if self.block.len() == BLOCK * 2 {
            self.write_block()?;
        }
        Ok(())
    }

    fn write_block(&mut self) -> Result<(), RecordError> {
        let mut sound = FrameBuf::with_size(2, self.block.len() / 2).map_err(because)?;
        sound.fill_interleaved(&self.block).map_err(because)?;
        self.context
            .fill_interleaved(&self.block)
            .map_err(because)?;
        let packed =
            flacenc::encode_fixed_size_frame(&self.encoder, &sound, self.blocks, &self.info)
                .map_err(because)?;
        self.bytes.clear();
        packed.write(&mut self.bytes).map_err(because)?;
        let bytes = self.bytes.as_slice();
        self.file.write_all(bytes)?;
        let (least, most) = self.sizes.unwrap_or((bytes.len(), bytes.len()));
        self.sizes = Some((least.min(bytes.len()), most.max(bytes.len())));
        self.blocks += 1;
        self.block.clear();
        Ok(())
    }

    pub(crate) fn flush(&mut self) -> Result<(), RecordError> {
        Ok(self.file.flush()?)
    }

    pub(crate) fn finalize(mut self) -> Result<(), RecordError> {
        if !self.block.is_empty() {
            self.block.resize(self.block.len().max(SHORTEST * 2), 0);
            self.write_block()?;
        }
        if let Some((least, most)) = self.sizes {
            self.info.set_frame_sizes(least, most).map_err(because)?;
        }
        self.info.set_total_samples(self.context.total_samples());
        self.info.set_md5_digest(&self.context.md5_digest());
        self.file.seek(SeekFrom::Start(0))?;
        self.write_start()?;
        self.flush()
    }
}
