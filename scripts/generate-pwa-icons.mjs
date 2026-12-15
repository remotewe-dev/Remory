import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

// Pure-Node zero-dependency PNG generator for Remory PWA & iOS icons (180, 192, 512)

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePngRgba(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    rgba.copy(raw, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 6 });

  return Buffer.concat([
    signature,
    makeChunk('IHDR', ihdr),
    makeChunk('IDAT', compressed),
    makeChunk('IEND', Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function distSegment(px, py, ax, ay, bx, by) {
  const pax = px - ax;
  const pay = py - ay;
  const bax = bx - ax;
  const bay = by - ay;
  const h = clamp01((pax * bax + pay * bay) / (bax * bax + bay * bay));
  return Math.hypot(pax - bax * h, pay - bay * h);
}

function distRightSemicircle(px, py, cx, cy, radius) {
  if (px >= cx) {
    return Math.abs(Math.hypot(px - cx, py - cy) - radius);
  }
  const dTop = Math.hypot(px - cx, py - (cy - radius));
  const dBot = Math.hypot(px - cx, py - (cy + radius));
  return Math.min(dTop, dBot);
}

function sdRoundedBox(px, py, halfW, halfH, radius) {
  const qx = Math.abs(px) - (halfW - radius);
  const qy = Math.abs(py) - (halfH - radius);
  const outside = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inside = Math.min(Math.max(qx, qy), 0);
  return outside + inside - radius;
}

function renderRemoryIcon(size, { rounded = true } = {}) {
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 512 / size;
  const aa = Math.max(1.2, scale * 0.9);

  for (let y = 0; y < size; y += 1) {
    const py = (y + 0.5) * scale;
    const tGrad = py / 512;
    const bgR = 50 + (20 - 50) * tGrad;
    const bgG = 50 + (20 - 50) * tGrad;
    const bgB = 54 + (22 - 54) * tGrad;

    for (let x = 0; x < size; x += 1) {
      const px = (x + 0.5) * scale;

      let alpha = 1;
      let r = bgR;
      let g = bgG;
      let b = bgB;

      if (rounded) {
        const dBox = sdRoundedBox(px - 256, py - 256, 256, 256, 116);
        alpha = 1 - smoothstep(-aa, aa, dBox);
        if (alpha <= 0.001) continue;

        // Subtle inner white hairline highlight
        const dInner = Math.abs(sdRoundedBox(px - 256, py - 256, 250, 250, 110)) - 2;
        const borderCov = (1 - smoothstep(-aa, aa, dInner)) * 0.12;
        if (borderCov > 0) {
          r = r * (1 - borderCov) + 255 * borderCov;
          g = g * (1 - borderCov) + 255 * borderCov;
          b = b * (1 - borderCov) + 255 * borderCov;
        }
      }

      // Crisp geometric "R"
      const dStem = distSegment(px, py, 174, 150, 174, 362);
      const dTop = distSegment(px, py, 174, 150, 264, 150);
      const dMid = distSegment(px, py, 174, 278, 264, 278);
      const dBowl = distRightSemicircle(px, py, 264, 214, 64);
      const dLeg = distSegment(px, py, 254, 278, 340, 362);
      const dR = Math.min(dStem, dTop, dMid, dBowl, dLeg) - 17;
      const rCov = 1 - smoothstep(-aa, aa, dR);

      if (rCov > 0) {
        r = r * (1 - rCov) + 245 * rCov;
        g = g * (1 - rCov) + 245 * rCov;
        b = b * (1 - rCov) + 247 * rCov;
      }

      // Apple Blue accent dot (#0A84FF)
      const dDot = Math.hypot(px - 354, py - 158) - 14;
      const dotCov = 1 - smoothstep(-aa, aa, dDot);
      if (dotCov > 0) {
        r = r * (1 - dotCov) + 10 * dotCov;
        g = g * (1 - dotCov) + 132 * dotCov;
        b = b * (1 - dotCov) + 255 * dotCov;
      }

      const idx = (y * size + x) * 4;
      rgba[idx] = Math.round(r);
      rgba[idx + 1] = Math.round(g);
      rgba[idx + 2] = Math.round(b);
      rgba[idx + 3] = Math.round(alpha * 255);
    }
  }

  return encodePngRgba(size, size, rgba);
}

const outDir = path.resolve('public/icons');
fs.mkdirSync(outDir, { recursive: true });

const targets = [
  { file: 'icon-192.png', size: 192, rounded: true },
  { file: 'icon-512.png', size: 512, rounded: true },
  { file: 'icon-512-maskable.png', size: 512, rounded: false },
  { file: 'apple-touch-icon.png', size: 180, rounded: false },
];

for (const t of targets) {
  const png = renderRemoryIcon(t.size, { rounded: t.rounded });
  fs.writeFileSync(path.join(outDir, t.file), png);
}

console.log('Generated Remory PWA PNG icons (180, 192, 512, maskable).');
