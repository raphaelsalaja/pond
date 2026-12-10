#!/usr/bin/env node

/**
 * Windows tray icons are not template images, so the black macOS glyph vanishes
 * on a dark taskbar. Recolour the existing glyph's alpha into a light and a dark
 * variant at the DPI steps Windows asks for (16px base, 1.25x, 1.5x, 2x).
 *
 * macOS also gets `trayDotTemplate`: the template glyph with a small dot in its
 * top-right corner, shown while Saves are running. It stays black on clear so
 * the menu bar tints it for light and dark.
 */

import { join, resolve } from "node:path";
import sharp from "sharp";

const resources = resolve(import.meta.dirname, "../resources");
const source = join(resources, "trayTemplate@2x.png");

/** In points on the 22pt slot, clear of the glyph's corner at 1x and 2x. */
const dot = { cx: 19.75, cy: 2.25, r: 1.75 };
const SUBSAMPLES = 8;

for (const { suffix, scale } of [
  { suffix: "", scale: 1 },
  { suffix: "@2x", scale: 2 },
]) {
  const { data, info } = await sharp(
    join(resources, `trayTemplate${suffix}.png`),
  )
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  for (let y = 0; y < info.height; y++) {
    for (let x = 0; x < info.width; x++) {
      const i = (y * info.width + x) * 4;
      const coverage = dotCoverage(x, y, scale);
      if (coverage === 0) continue;
      data[i] = 0;
      data[i + 1] = 0;
      data[i + 2] = 0;
      data[i + 3] = Math.max(data[i + 3], Math.round(coverage * 255));
    }
  }
  await sharp(data, { raw: info })
    .png()
    .toFile(join(resources, `trayDotTemplate${suffix}.png`));
}

function dotCoverage(px, py, scale) {
  const r = dot.r * scale;
  let inside = 0;
  for (let sy = 0; sy < SUBSAMPLES; sy++) {
    for (let sx = 0; sx < SUBSAMPLES; sx++) {
      const dx = px + (sx + 0.5) / SUBSAMPLES - dot.cx * scale;
      const dy = py + (sy + 0.5) / SUBSAMPLES - dot.cy * scale;
      if (dx * dx + dy * dy <= r * r) inside += 1;
    }
  }
  return inside / (SUBSAMPLES * SUBSAMPLES);
}

const variants = [
  { name: "trayWinLight", color: { r: 255, g: 255, b: 255 } },
  { name: "trayWinDark", color: { r: 0, g: 0, b: 0 } },
];
const scales = [
  { suffix: "", size: 16 },
  { suffix: "@1.25x", size: 20 },
  { suffix: "@1.5x", size: 24 },
  { suffix: "@2x", size: 32 },
];

for (const { name, color } of variants) {
  for (const { suffix, size } of scales) {
    const alpha = await sharp(source)
      .resize(size, size, { kernel: "lanczos3" })
      .extractChannel("alpha")
      .raw()
      .toBuffer();
    await sharp({
      create: { width: size, height: size, channels: 3, background: color },
    })
      .joinChannel(alpha, { raw: { width: size, height: size, channels: 1 } })
      .png()
      .toFile(join(resources, `${name}${suffix}.png`));
  }
}
