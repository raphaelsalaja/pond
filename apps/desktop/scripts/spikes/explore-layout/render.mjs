/** Writes layout maps as PNG files with no image dependency: plain RGB buffers through zlib. */
import { writeFileSync } from "node:fs";
import { deflateSync } from "node:zlib";

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xff_ff_ff_ff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

export function createCanvas(width, height, background = [250, 250, 249]) {
  const pixels = Buffer.alloc(width * height * 3);
  for (let i = 0; i < width * height; i++) pixels.set(background, i * 3);
  return { width, height, pixels };
}

export function fillRect(canvas, x, y, w, h, color) {
  const x0 = Math.max(0, Math.round(x));
  const y0 = Math.max(0, Math.round(y));
  const x1 = Math.min(canvas.width, Math.round(x + w));
  const y1 = Math.min(canvas.height, Math.round(y + h));
  for (let py = y0; py < y1; py++) {
    for (let px = x0; px < x1; px++)
      canvas.pixels.set(color, (py * canvas.width + px) * 3);
  }
}

export function savePng(canvas, file) {
  const { width, height, pixels } = canvas;
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 3 + 1)] = 0;
    pixels.copy(
      raw,
      y * (width * 3 + 1) + 1,
      y * width * 3,
      (y + 1) * width * 3,
    );
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 2;
  writeFileSync(
    file,
    Buffer.concat([
      Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      chunk("IHDR", header),
      chunk("IDAT", deflateSync(raw)),
      chunk("IEND", Buffer.alloc(0)),
    ]),
  );
}

/** Fits card-unit positions into a square image, centred, with a margin. */
export function fitter(pos, n, size, margin = 24) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, pos[i * 2]);
    minY = Math.min(minY, pos[i * 2 + 1]);
    maxX = Math.max(maxX, pos[i * 2] + 1);
    maxY = Math.max(maxY, pos[i * 2 + 1] + 1);
  }
  const span = Math.max(maxX - minX, maxY - minY);
  const scale = (size - margin * 2) / span;
  const offX = margin + ((span - (maxX - minX)) * scale) / 2;
  const offY = margin + ((span - (maxY - minY)) * scale) / 2;
  return {
    scale,
    at: (i) => [
      offX + (pos[i * 2] - minX) * scale,
      offY + (pos[i * 2 + 1] - minY) * scale,
    ],
  };
}

const DIGITS =
  "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz#$%*+,-.:;=?@[]^_{|}~";

function decode83(text) {
  let value = 0;
  for (const char of text) value = value * 83 + DIGITS.indexOf(char);
  return value;
}

const toLinear = (v) => {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
};
const toSrgb = (v) => {
  const c = Math.max(0, Math.min(1, v));
  return Math.round(
    (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055) * 255,
  );
};

/** The blurhash's average colour (its DC term) as sRGB, or null when there is no hash. */
export function blurhashAverage(hash) {
  if (!hash || hash.length < 6) return null;
  const dc = decode83(hash.slice(2, 6));
  return [dc >> 16, (dc >> 8) & 255, dc & 255];
}

/** Decodes a blurhash into a `size` × `size` RGB tile, or null when the hash is malformed. */
export function blurhashTile(hash, size) {
  if (!hash || hash.length < 6) return null;
  const sizeFlag = decode83(hash[0]);
  const nx = (sizeFlag % 9) + 1;
  const ny = Math.floor(sizeFlag / 9) + 1;
  if (hash.length !== 4 + 2 * nx * ny) return null;
  const maxValue = (decode83(hash[1]) + 1) / 166;
  const colors = [];
  const dc = decode83(hash.slice(2, 6));
  colors.push([
    toLinear(dc >> 16),
    toLinear((dc >> 8) & 255),
    toLinear(dc & 255),
  ]);
  for (let i = 1; i < nx * ny; i++) {
    const v = decode83(hash.slice(4 + i * 2, 6 + i * 2));
    const q = [Math.floor(v / 361), Math.floor(v / 19) % 19, v % 19];
    colors.push(q.map((x) => Math.sign(x - 9) * ((x - 9) / 9) ** 2 * maxValue));
  }
  const tile = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const rgb = [0, 0, 0];
      for (let j = 0; j < ny; j++) {
        for (let i = 0; i < nx; i++) {
          const basis =
            Math.cos((Math.PI * x * i) / size) *
            Math.cos((Math.PI * y * j) / size);
          const c = colors[i + j * nx];
          rgb[0] += c[0] * basis;
          rgb[1] += c[1] * basis;
          rgb[2] += c[2] * basis;
        }
      }
      tile.set(rgb.map(toSrgb), (y * size + x) * 3);
    }
  }
  return tile;
}

export function drawTile(canvas, x, y, tile, size) {
  const x0 = Math.round(x);
  const y0 = Math.round(y);
  for (let ty = 0; ty < size; ty++) {
    const py = y0 + ty;
    if (py < 0 || py >= canvas.height) continue;
    for (let tx = 0; tx < size; tx++) {
      const px = x0 + tx;
      if (px < 0 || px >= canvas.width) continue;
      tile.copy(
        canvas.pixels,
        (py * canvas.width + px) * 3,
        (ty * size + tx) * 3,
        (ty * size + tx) * 3 + 3,
      );
    }
  }
}

/** Ten distinguishable hues for Sources, most common first; the rest share grey. */
export const PALETTE = [
  [31, 119, 180],
  [255, 127, 14],
  [44, 160, 44],
  [214, 39, 40],
  [148, 103, 189],
  [140, 86, 75],
  [227, 119, 194],
  [23, 190, 207],
  [188, 189, 34],
  [57, 59, 121],
];
export const OTHER = [170, 170, 170];
