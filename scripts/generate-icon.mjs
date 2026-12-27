import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Generates crisp multi-size Windows .ico (16, 32, 48, 64, 128, 256) + PNG icon
// Motif: Forged dark-slate chamfered shield with emerald anvil-T glyph (clean at tray 16px & installer 256px)
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}

function encodePng(size, rgba) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    const rowStart = y * (size * 4 + 1);
    raw[rowStart] = 0;
    rgba.copy(raw, rowStart + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  const idat = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function roundedRectSdf(x, y, cx, cy, hw, hh, r) {
  const dx = Math.abs(x - cx) - hw + r;
  const dy = Math.abs(y - cy) - hh + r;
  const mx = Math.max(dx, 0);
  const my = Math.max(dy, 0);
  return Math.hypot(mx, my) + Math.min(Math.max(dx, dy), 0) - r;
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const v = (y + 0.5) / size;
      const idx = (y * size + x) * 4;

      const dOuter = roundedRectSdf(u, v, 0.5, 0.5, 0.44, 0.44, 0.22);
      const aa = 1 / size;
      const mask = Math.max(0, Math.min(1, 0.5 - dOuter / aa));
      if (mask <= 0) {
        buf[idx + 3] = 0;
        continue;
      }

      // Base slate forged background with subtle vertical depth
      let r = Math.round(16 + (1 - v) * 14);
      let g = Math.round(24 + (1 - v) * 20);
      let b = Math.round(33 + (1 - v) * 22);

      // Subtle inner rim highlight
      const dInner = roundedRectSdf(u, v, 0.5, 0.5, 0.39, 0.39, 0.17);
      if (dInner > -0.025 && dInner < 0.0) {
        const edge = 0.25 + (1 - v) * 0.25;
        r = Math.round(r * (1 - edge) + 52 * edge);
        g = Math.round(g * (1 - edge) + 211 * edge);
        b = Math.round(b * (1 - edge) + 153 * edge);
      }

      // Bold emerald "T" anvil glyph
      const topBar = roundedRectSdf(u, v, 0.5, 0.33, 0.26, 0.075, 0.032);
      const stem = roundedRectSdf(u, v, 0.5, 0.56, 0.08, 0.22, 0.03);
      const tDist = Math.min(topBar, stem);
      const tMask = Math.max(0, Math.min(1, 0.5 - tDist / aa));

      if (tMask > 0) {
        const tr = Math.round(34 + (1 - v) * 26);
        const tg = Math.round(197 + (1 - v) * 32);
        const tb = Math.round(138 + (1 - v) * 24);
        r = Math.round(r * (1 - tMask) + tr * tMask);
        g = Math.round(g * (1 - tMask) + tg * tMask);
        b = Math.round(b * (1 - tMask) + tb * tMask);
      }

      // Small gold rivet dot at bottom-right of glyph (Terraria lantern accent)
      const dotDist = Math.hypot(u - 0.72, v - 0.71) - 0.055;
      const dotMask = Math.max(0, Math.min(1, 0.5 - dotDist / aa));
      if (dotMask > 0) {
        r = Math.round(r * (1 - dotMask) + 245 * dotMask);
        g = Math.round(g * (1 - dotMask) + 178 * dotMask);
        b = Math.round(b * (1 - dotMask) + 54 * dotMask);
      }

      buf[idx] = r;
      buf[idx + 1] = g;
      buf[idx + 2] = b;
      buf[idx + 3] = Math.round(mask * 255);
    }
  }
  return encodePng(size, buf);
}

function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: renderIcon(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2); // ICO
  header.writeUInt16LE(images.length, 4);

  const dir = Buffer.alloc(16 * images.length);
  let offset = 6 + dir.length;
  images.forEach((img, i) => {
    const p = i * 16;
    dir[p] = img.size >= 256 ? 0 : img.size;
    dir[p + 1] = img.size >= 256 ? 0 : img.size;
    dir[p + 2] = 0;
    dir[p + 3] = 0;
    dir.writeUInt16LE(1, p + 4);
    dir.writeUInt16LE(32, p + 6);
    dir.writeUInt32LE(img.data.length, p + 8);
    dir.writeUInt32LE(offset, p + 12);
    offset += img.data.length;
  });

  return Buffer.concat([header, dir, ...images.map((i) => i.data)]);
}

const outDir = path.resolve('build');
fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'icon.png'), renderIcon(256));
fs.writeFileSync(path.join(outDir, 'icon.ico'), buildIco([16, 24, 32, 48, 64, 128, 256]));
console.log('Generated build/icon.png and build/icon.ico cleanly.');
