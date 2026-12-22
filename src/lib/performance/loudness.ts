/**
 * The level matched tracks play at, in LUFS. Loud club masters measure about -6 to -9, so most get
 * turned down a little, which leaves room for two at once.
 */
const TARGET_LUFS = -11;
const MAX_TRIM_DB = 12;

/** Trim in dB, to a tenth, that brings a track of this loudness to the common level. */
export function matchingTrim(lufs: number): number {
  const db = Math.round((TARGET_LUFS - lufs) * 10) / 10;
  // The sum turns a -0 into 0.
  return Math.min(MAX_TRIM_DB, Math.max(-MAX_TRIM_DB, db)) + 0;
}

export function formatTrim(db: number): string {
  const sign = db > 0 ? '+' : db < 0 ? '−' : '';
  return sign + Math.abs(db).toFixed(1);
}
