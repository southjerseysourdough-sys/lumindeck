/** `m:ss.t` for times under an hour, `h:mm:ss.t` above. Negative input is treated as zero. */
export function formatTime(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const tenths = Math.floor(safe * 10);
  const t = tenths % 10;
  const totalSeconds = Math.floor(tenths / 10);
  const s = totalSeconds % 60;
  const m = Math.floor(totalSeconds / 60) % 60;
  const h = Math.floor(totalSeconds / 3600);
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${String(h)}:${String(m).padStart(2, '0')}:${ss}.${String(t)}`;
  return `${String(m)}:${ss}.${String(t)}`;
}

/** `m:ss` or `h:mm:ss`, for the length of a track. */
export function formatLength(seconds: number): string {
  return formatTime(Math.round(seconds)).slice(0, -2);
}

export function formatRate(hz: number): string {
  const khz = hz / 1000;
  return `${Number.isInteger(khz) ? khz.toFixed(0) : khz.toFixed(1)} kHz`;
}

export function formatChannels(channels: number): string {
  if (channels === 1) return 'Mono';
  if (channels === 2) return 'Stereo';
  return `${String(channels)} ch`;
}
