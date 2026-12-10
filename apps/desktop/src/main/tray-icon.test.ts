import { existsSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { trayIconNames } from "./tray-icon";

const resources = join(__dirname, "../../resources");

async function glyphBrightness(file: string): Promise<number> {
  const { data } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let max = 0;
  let opaque = 0;
  for (let i = 0; i < data.length; i += 4) {
    if ((data[i + 3] ?? 0) === 0) continue;
    opaque += 1;
    max = Math.max(max, data[i] ?? 0);
  }
  expect(opaque).toBeGreaterThan(0);
  return max;
}

describe("trayIconNames", () => {
  it("keeps the template glyph on macOS", () => {
    expect(trayIconNames("darwin", true)).toEqual([
      "trayTemplate.png",
      "tray.png",
    ]);
  });

  it("puts the dot glyph first on macOS while Saves run, with the plain glyph as fallback", () => {
    expect(trayIconNames("darwin", false, true)).toEqual([
      "trayDotTemplate.png",
      "trayTemplate.png",
      "tray.png",
    ]);
    expect(trayIconNames("darwin", false, false)).toEqual([
      "trayTemplate.png",
      "tray.png",
    ]);
  });

  it("keeps Windows and Linux on their themed glyph whatever the dot says", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(trayIconNames(platform, true, true)).toEqual(["trayWinLight.png"]);
      expect(trayIconNames(platform, false, true)).toEqual(["trayWinDark.png"]);
    }
  });

  it("picks the light glyph for dark Windows and Linux themes and the dark glyph otherwise", () => {
    for (const platform of ["win32", "linux"] as const) {
      expect(trayIconNames(platform, true)).toEqual(["trayWinLight.png"]);
      expect(trayIconNames(platform, false)).toEqual(["trayWinDark.png"]);
    }
  });
});

describe("Windows tray assets", () => {
  it("ships every DPI step with a visible, correctly coloured glyph", async () => {
    for (const [suffix, size] of [
      ["", 16],
      ["@1.25x", 20],
      ["@1.5x", 24],
      ["@2x", 32],
    ] as const) {
      const light = join(resources, `trayWinLight${suffix}.png`);
      const dark = join(resources, `trayWinDark${suffix}.png`);
      expect(existsSync(light)).toBe(true);
      expect(existsSync(dark)).toBe(true);
      expect((await sharp(light).metadata()).width).toBe(size);
      expect(await glyphBrightness(light)).toBe(255);
      expect(await glyphBrightness(dark)).toBe(0);
    }
  });
});

async function alphaOf(file: string) {
  const { data, info } = await sharp(file)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, width: info.width, height: info.height };
}

describe("macOS dot tray assets", () => {
  it("adds a black template dot in the top-right corner, clear of the glyph at 1x and 2x", async () => {
    for (const [suffix, size, scale] of [
      ["", 22, 1],
      ["@2x", 44, 2],
    ] as const) {
      const file = join(resources, `trayDotTemplate${suffix}.png`);
      expect(existsSync(file)).toBe(true);
      const plain = await alphaOf(join(resources, `trayTemplate${suffix}.png`));
      const dotted = await alphaOf(file);
      expect([dotted.width, dotted.height]).toEqual([size, size]);

      const glyph: Array<[number, number]> = [];
      const dot: Array<[number, number]> = [];
      const tinted: Array<[number, number]> = [];
      const glyphChanged: Array<[number, number]> = [];
      for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
          const i = (y * size + x) * 4;
          const before = plain.data[i + 3] ?? 0;
          const after = dotted.data[i + 3] ?? 0;
          const black =
            dotted.data[i] === 0 &&
            dotted.data[i + 1] === 0 &&
            dotted.data[i + 2] === 0;
          if (after > 0 && !black) tinted.push([x, y]);
          if (before > 0) glyph.push([x, y]);
          if (before > 0 && after !== before) glyphChanged.push([x, y]);
          if (before === 0 && after > 0) dot.push([x, y]);
        }
      }

      // Template images are black on clear so the menu bar can tint them.
      expect(tinted).toEqual([]);
      expect(glyphChanged).toEqual([]);
      expect(dot.length).toBeGreaterThan(0);
      for (const [x, y] of dot) {
        expect(x).toBeGreaterThanOrEqual(size * 0.75);
        expect(y).toBeLessThan(size * 0.25);
        for (const [gx, gy] of glyph) {
          // At least one clear point between the dot and the glyph.
          expect(Math.max(Math.abs(x - gx), Math.abs(y - gy))).toBeGreaterThan(
            scale,
          );
        }
      }
    }
  });
});
