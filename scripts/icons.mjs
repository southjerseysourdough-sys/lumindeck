// Regenerates the app icons from assets/brand. The sizes a taskbar or title bar uses come from a
// simpler drawing, because the glow and the thin ring of the large one blur there.
// Run with `node scripts/icons.mjs`.
import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ICONS = 'src-tauri/icons';
const SMALL = [16, 20, 24, 32];
const LARGE = [40, 48, 64, 256];

const dir = mkdtempSync(join(tmpdir(), 'lumindeck-icons-'));
const tauri = join('node_modules', '@tauri-apps', 'cli', 'tauri.js');

/** Draws the sizes and returns the folder they are in. */
function draw(source, name, sizes) {
  const out = join(dir, name);
  const args = [tauri, 'icon', join('assets', 'brand', source), '--output', out];
  execFileSync(process.execPath, sizes ? [...args, '--png', sizes.join(',')] : args, {
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  return out;
}

try {
  const all = draw('lumindeck-mark.svg', 'all');
  const small = draw('lumindeck-mark-small.svg', 'small', SMALL);
  const large = draw('lumindeck-mark.svg', 'large', LARGE);
  const png = (folder, size) => readFileSync(join(folder, `${size}x${size}.png`));

  for (const file of ['icon.icns', 'icon.png', '64x64.png', '128x128.png', '128x128@2x.png']) {
    cpSync(join(all, file), join(ICONS, file));
  }
  writeFileSync(join(ICONS, '32x32.png'), png(small, 32));

  // An .ico file is a list of pictures: a header, an entry for each one, then the PNG files.
  const images = [
    ...SMALL.map((size) => ({ size, data: png(small, size) })),
    ...LARGE.map((size) => ({ size, data: png(large, size) })),
  ];
  const head = Buffer.alloc(6 + 16 * images.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(images.length, 4);
  let offset = head.length;
  images.forEach(({ size, data }, i) => {
    const at = 6 + 16 * i;
    head.writeUInt8(size % 256, at);
    head.writeUInt8(size % 256, at + 1);
    head.writeUInt16LE(1, at + 4);
    head.writeUInt16LE(32, at + 6);
    head.writeUInt32LE(data.length, at + 8);
    head.writeUInt32LE(offset, at + 12);
    offset += data.length;
  });
  writeFileSync(join(ICONS, 'icon.ico'), Buffer.concat([head, ...images.map(({ data }) => data)]));
} finally {
  rmSync(dir, { recursive: true, force: true });
}
