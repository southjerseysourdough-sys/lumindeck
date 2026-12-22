/** Bins per second of track; `BINS_PER_SECOND` in `crates/analysis`. */
export const BINS_PER_SECOND = 200;
export const BANDS = 3;

/**
 * The waveform of one track as it arrives from the engine: per bin the peak level of lows, mids
 * and highs. These are display values, not audio.
 */
export class WaveformBins {
  private bytes = new Uint8Array(BINS_PER_SECOND * 60 * BANDS);
  /** Bins received so far. */
  count = 0;
  complete = false;

  /** Takes in a reply of the `waveform` command: a "complete" byte, then bins. */
  append(reply: Uint8Array): void {
    const added = reply.subarray(1);
    const start = this.count * BANDS;
    if (start + added.length > this.bytes.length) {
      const larger = new Uint8Array(Math.max(this.bytes.length * 2, start + added.length));
      larger.set(this.bytes);
      this.bytes = larger;
    }
    this.bytes.set(added, start);
    this.count += Math.floor(added.length / BANDS);
    this.complete = reply[0] === 1;
  }

  /**
   * Level (0 to 1) of a band over a stretch of track, given in bins. The loudest bin counts, so a
   * short click never disappears between two pixels. A stretch inside one bin blends towards the
   * next, which keeps a close-up smooth.
   */
  level(band: number, from: number, to: number): number {
    const first = Math.max(0, Math.floor(from));
    if (to <= 0 || first >= this.count) return 0;
    const at = (bin: number) =>
      bin < this.count ? (this.bytes[bin * BANDS + band] ?? 0) / 255 : 0;
    if (to - from < 1) {
      const between = Math.max(0, from) - first;
      return at(first) * (1 - between) + at(first + 1) * between;
    }
    const end = Math.min(this.count, Math.ceil(to));
    let peak = 0;
    for (let bin = first; bin < end; bin += 1) peak = Math.max(peak, at(bin));
    return peak;
  }
}
