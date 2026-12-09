import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { frameCard, frameNativePost, surfaceOf } from "./frame";

const THREADS_DARK = { r: 24, g: 24, b: 24 };
const X_DARK = { r: 0, g: 0, b: 0 };

/** A card that fills its canvas with `surface`, with a white block of content inset like a post. */
async function post(surface: { r: number; g: number; b: number }) {
  const content = await sharp({
    create: {
      width: 20,
      height: 20,
      channels: 4,
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    },
  })
    .png()
    .toBuffer();
  return sharp({
    create: {
      width: 100,
      height: 60,
      channels: 4,
      background: { ...surface, alpha: 1 },
    },
  })
    .composite([{ input: content, left: 40, top: 20 }])
    .png()
    .toBuffer();
}

async function pixel(png: Buffer, x: number, y: number) {
  const { data, info } = await sharp(png)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const i = (y * info.width + x) * info.channels;
  return { r: data[i], g: data[i + 1], b: data[i + 2], alpha: data[i + 3] };
}

describe("surfaceOf", () => {
  it("reads the surface a native post fills its canvas with", async () => {
    expect(await surfaceOf(await post(THREADS_DARK))).toEqual(THREADS_DARK);
    expect(await surfaceOf(await post(X_DARK))).toEqual(X_DARK);
  });

  it("finds no surface in a see-through corner or a broken image", async () => {
    const clear = await sharp({
      create: {
        width: 4,
        height: 4,
        channels: 4,
        background: { r: 0, g: 0, b: 0, alpha: 0 },
      },
    })
      .png()
      .toBuffer();
    expect(await surfaceOf(clear)).toBeNull();
    expect(await surfaceOf(Buffer.from("not a png"))).toBeNull();
  });
});

describe("frameNativePost", () => {
  const options = { padCss: 24, radiusCss: 16, scale: 2 };

  it("pads a dark Threads card in its own grey, not a black halo", async () => {
    const framed = await frameNativePost(
      await post(THREADS_DARK),
      "dark",
      options,
    );
    expect(framed.width).toBe(100 + 2 * 48);
    expect(framed.height).toBe(60 + 2 * 48);
    expect(await pixel(framed.bytes, 24, framed.height / 2)).toEqual({
      ...THREADS_DARK,
      alpha: 255,
    });
    expect(await pixel(framed.bytes, framed.width / 2, 24)).toEqual({
      ...THREADS_DARK,
      alpha: 255,
    });
  });

  it("keeps X's black frame in dark mode", async () => {
    const framed = await frameNativePost(await post(X_DARK), "dark", options);
    expect(await pixel(framed.bytes, 24, framed.height / 2)).toEqual({
      ...X_DARK,
      alpha: 255,
    });
  });

  it("rounds the framed card's corners", async () => {
    const framed = await frameNativePost(
      await post(THREADS_DARK),
      "dark",
      options,
    );
    expect((await pixel(framed.bytes, 0, 0)).alpha).toBe(0);
  });
});

describe("frameCard", () => {
  it("falls back to the theme's page colour without a surface", async () => {
    const card = await post(THREADS_DARK);
    const dark = await frameCard(card, "dark", {
      padCss: 24,
      radiusCss: 0,
      scale: 2,
    });
    const light = await frameCard(card, "light", {
      padCss: 24,
      radiusCss: 0,
      scale: 2,
    });
    expect(await pixel(dark.bytes, 0, 0)).toEqual({
      r: 0,
      g: 0,
      b: 0,
      alpha: 255,
    });
    expect(await pixel(light.bytes, 0, 0)).toEqual({
      r: 255,
      g: 255,
      b: 255,
      alpha: 255,
    });
  });
});
