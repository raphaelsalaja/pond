import { loadSharp } from "../../lib/sharp";

export interface FrameColor {
  r: number;
  g: number;
  b: number;
}

export interface FramedCard {
  bytes: Buffer;
  width: number;
  height: number;
}

interface FrameOptions {
  padCss: number;
  radiusCss: number;
  scale: number;
  /** The colour the padding continues; the theme's page colour when omitted. */
  surface?: FrameColor | null;
}

const PAGE: Record<"light" | "dark", FrameColor> = {
  light: { r: 255, g: 255, b: 255 },
  dark: { r: 0, g: 0, b: 0 },
};

/**
 * A native post fills its whole canvas with its surface and keeps content inset,
 * so its top-left pixel is that surface: black for X, #181818 for Threads in dark.
 */
export async function surfaceOf(png: Buffer): Promise<FrameColor | null> {
  const sharp = await loadSharp();
  try {
    const { data, info } = await sharp(png)
      .ensureAlpha()
      .extract({ left: 0, top: 0, width: 1, height: 1 })
      .raw()
      .toBuffer({ resolveWithObject: true });
    if (info.channels < 4 || data.length < 4) return null;
    const [r = 0, g = 0, b = 0, alpha = 0] = data;
    /** A see-through corner has no surface to continue. */
    if (alpha < 255) return null;
    return { r, g, b };
  } catch {
    return null;
  }
}

async function roundCorners(bytes: Buffer, radiusPx: number): Promise<Buffer> {
  const sharp = await loadSharp();
  if (radiusPx <= 0) return bytes;
  const meta = await sharp(bytes).metadata();
  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < 2 || height < 2) return bytes;
  const r = Math.min(radiusPx, Math.floor(Math.min(width, height) / 2));
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" rx="${r}" ry="${r}" fill="#fff"/></svg>`,
  );
  return sharp(bytes)
    .ensureAlpha()
    .composite([{ input: mask, blend: "dest-in" }])
    .png()
    .toBuffer();
}

/** Pads a card in its surface colour and rounds the result, so padding and card read as one object. */
export async function frameCard(
  bytes: Buffer,
  scheme: "light" | "dark",
  { padCss, radiusCss, scale, surface }: FrameOptions,
): Promise<FramedCard> {
  const sharp = await loadSharp();
  const color = surface ?? PAGE[scheme];
  let pipeline = sharp(bytes);
  if (padCss > 0) {
    const p = padCss * scale;
    pipeline = pipeline.extend({
      top: p,
      bottom: p,
      left: p,
      right: p,
      background: { ...color, alpha: 1 },
    });
  }
  const out = await pipeline.png().toBuffer({ resolveWithObject: true });
  if (radiusCss <= 0) {
    return { bytes: out.data, width: out.info.width, height: out.info.height };
  }
  const rounded = await roundCorners(out.data, radiusCss * scale);
  const meta = await sharp(rounded).metadata();
  return {
    bytes: rounded,
    width: meta.width ?? out.info.width,
    height: meta.height ?? out.info.height,
  };
}

/** A natively drawn post is framed in its own surface, so a grey Threads card gets no black halo. */
export async function frameNativePost(
  png: Buffer,
  scheme: "light" | "dark",
  options: Omit<FrameOptions, "surface">,
): Promise<FramedCard> {
  return frameCard(png, scheme, { ...options, surface: await surfaceOf(png) });
}
