#!/usr/bin/env node
/**
 * Génère les icônes PNG PWA officielles (192x192, 512x512, maskable 512x512,
 * apple-touch-icon 180x180) sans aucune dépendance externe (zlib natif Node).
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, "..");
const iconsDir = path.join(rootDir, "public", "icons");
fs.mkdirSync(iconsDir, { recursive: true });

// Table CRC32 pour chunks PNG valides
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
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
    raw[y * (stride + 1)] = 0; // filter None
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  let t = ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function renderIcon(size, maskable = false) {
  const rgba = Buffer.alloc(size * size * 4);
  const pad = maskable ? 0.12 : 0.04;
  const radius = maskable ? 0 : size * 0.2;

  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const idx = (y * size + x) * 4;
      const nx = x / size;
      const ny = y / size;

      // Coin arrondi pour icônes standard
      let inside = true;
      if (!maskable && radius > 0) {
        const rx = Math.max(radius - x, 0, x - (size - 1 - radius));
        const ry = Math.max(radius - y, 0, y - (size - 1 - radius));
        if (rx * rx + ry * ry > radius * radius) {
          inside = false;
        }
      }

      if (!inside) {
        rgba[idx] = 0;
        rgba[idx + 1] = 0;
        rgba[idx + 2] = 0;
        rgba[idx + 3] = 0;
        continue;
      }

      // Dégradé sombre noir/bordeaux profond -> bleu nuit subtil
      let r = Math.round(9 + ny * 10);
      let g = Math.round(10 + ny * 8);
      let b = Math.round(16 + (1 - ny) * 18);

      // Cadre terminal intérieur
      const inset = pad + 0.08;
      const inBox =
        nx >= inset && nx <= 1 - inset && ny >= inset && ny <= 1 - inset;
      const onBorder =
        inBox &&
        (nx < inset + 0.022 ||
          nx > 1 - inset - 0.022 ||
          ny < inset + 0.022 ||
          ny > 1 - inset - 0.022);

      if (onBorder) {
        r = 220;
        g = 38;
        b = 38;
      } else if (inBox) {
        r = 12;
        g = 12;
        b = 14;
      }

      // Symbole prompt ">_" haute netteté
      const s = maskable ? 0.72 : 0.88;
      const ox = (nx - 0.5) / s + 0.5;
      const oy = (ny - 0.5) / s + 0.5;
      const stroke = 0.038;

      const d1 = distToSegment(ox, oy, 0.27, 0.34, 0.46, 0.50);
      const d2 = distToSegment(ox, oy, 0.46, 0.50, 0.27, 0.66);
      const d3 = distToSegment(ox, oy, 0.52, 0.65, 0.74, 0.65);

      if (d1 < stroke || d2 < stroke) {
        // Chevron vert Debian lumineux
        r = 138;
        g = 226;
        b = 52;
      } else if (d3 < stroke) {
        // Curseur rouge accent Mysterious Terminal
        r = 239;
        g = 68;
        b = 68;
      }

      rgba[idx] = r;
      rgba[idx + 1] = g;
      rgba[idx + 2] = b;
      rgba[idx + 3] = 255;
    }
  }

  return encodePng(size, size, rgba);
}

const targets = [
  { file: path.join(iconsDir, "icon-192.png"), size: 192, maskable: false },
  { file: path.join(iconsDir, "icon-512.png"), size: 512, maskable: false },
  {
    file: path.join(iconsDir, "icon-maskable-512.png"),
    size: 512,
    maskable: true,
  },
  {
    file: path.join(rootDir, "public", "apple-touch-icon.png"),
    size: 180,
    maskable: false,
  },
];

for (const target of targets) {
  const png = renderIcon(target.size, target.maskable);
  fs.writeFileSync(target.file, png);
  console.log(
    `[pwa-icons] Généré ${path.relative(rootDir, target.file)} (${png.length} octets)`
  );
}
