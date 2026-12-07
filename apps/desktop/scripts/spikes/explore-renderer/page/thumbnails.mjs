/**
 * Synthetic thumbnails and the decode queue both renderers share.
 * The pool mirrors Pond's Thumbnail sidecars: a 160 px wide `small` and a 480 px wide `medium` JPEG per image
 * (`save-preview-file.ts`), at the aspect ratios Saves come in. Nothing is cropped to a square.
 */
import { rng } from "./layout.mjs";

/** Level-of-detail tiers, by the card's longest side in device pixels. Below the first tier a card is drawn as its average colour. */
export const TIERS = [32, 64, 128, 256, 512];
/** Cards shorter than this on screen, in CSS px, are drawn as a colour swatch and never decoded. */
export const SWATCH_BELOW_CSS_PX = 6;

/** Width over height, weighted roughly like a Library of posts, photos, screenshots and video stills. */
const ASPECTS = [
  [16 / 9, 5],
  [4 / 3, 3],
  [1, 4],
  [3 / 4, 3],
  [9 / 16, 3],
  [2 / 3, 3],
  [3 / 2, 2],
  [1.91, 2],
  [9 / 19.5, 1],
  [21 / 9, 1],
];

export function tierFor(devicePx) {
  for (let t = 0; t < TIERS.length; t++) {
    if (TIERS[t] >= devicePx * 0.9) return t;
  }
  return TIERS.length - 1;
}

function pickAspect(random) {
  const total = ASPECTS.reduce((sum, [, weight]) => sum + weight, 0);
  let roll = random() * total;
  for (const [aspect, weight] of ASPECTS) {
    roll -= weight;
    if (roll <= 0) return aspect;
  }
  return 1;
}

function noiseTile(random) {
  const tile = new OffscreenCanvas(128, 128);
  const ctx = tile.getContext("2d");
  const data = ctx.createImageData(128, 128);
  for (let i = 0; i < data.data.length; i += 4) {
    const v = random() * 255;
    data.data[i] = v;
    data.data[i + 1] = v;
    data.data[i + 2] = v;
    data.data[i + 3] = 255;
  }
  ctx.putImageData(data, 0, 0);
  return tile;
}

/** Gradient, shapes, text-like bars and grain, so JPEG sizes and decode times land near real thumbnails. */
function paint(ctx, w, h, random, grain) {
  const hue = random() * 360;
  const gradient = ctx.createLinearGradient(0, 0, w * random(), h);
  gradient.addColorStop(0, `hsl(${hue} 55% ${30 + random() * 40}%)`);
  gradient.addColorStop(
    1,
    `hsl(${(hue + 40 + random() * 120) % 360} 60% ${20 + random() * 50}%)`,
  );
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, w, h);
  for (let s = 0; s < 6 + random() * 10; s++) {
    ctx.fillStyle = `hsl(${(hue + random() * 180) % 360} 70% ${random() * 100}% / ${0.3 + random() * 0.6})`;
    if (random() < 0.5) {
      ctx.beginPath();
      ctx.arc(random() * w, random() * h, 10 + random() * w * 0.3, 0, 7);
      ctx.fill();
    } else {
      ctx.fillRect(
        random() * w,
        random() * h,
        random() * w,
        random() * h * 0.4,
      );
    }
  }
  ctx.fillStyle = random() < 0.5 ? "#111" : "#f4f4f4";
  for (let line = 0; line < 4 + random() * 8; line++) {
    ctx.fillRect(w * 0.08, h * 0.1 + line * 14, w * (0.3 + random() * 0.55), 7);
  }
  ctx.globalAlpha = 0.12;
  ctx.fillStyle = ctx.createPattern(grain, "repeat");
  ctx.translate(-random() * 128, -random() * 128);
  ctx.fillRect(0, 0, w + 128, h + 128);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
}

async function scaled(source, width) {
  const height = Math.max(
    1,
    Math.round((width * source.height) / source.width),
  );
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, width, height);
  return canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 });
}

export async function makePool(size, seed = 7) {
  const random = rng(seed);
  const grain = noiseTile(random);
  const entries = [];
  const probe = new OffscreenCanvas(1, 1).getContext("2d", {
    willReadFrequently: true,
  });
  for (let i = 0; i < size; i++) {
    const aspect = pickAspect(random);
    const w = 480;
    const h = Math.round(480 / aspect);
    const canvas = new OffscreenCanvas(w, h);
    paint(canvas.getContext("2d"), w, h, random, grain);
    const [medium, small] = await Promise.all([
      canvas.convertToBlob({ type: "image/jpeg", quality: 0.82 }),
      scaled(canvas, 160),
    ]);
    probe.drawImage(canvas, 0, 0, 1, 1);
    const [r, g, b] = probe.getImageData(0, 0, 1, 1).data;
    entries.push({
      aspect,
      medium,
      small,
      rgb: [r / 255, g / 255, b / 255],
      css: `rgb(${r} ${g} ${b})`,
    });
  }
  return entries;
}

/**
 * Decodes thumbnails off the main thread with `createImageBitmap`, nearest-to-centre first, a few at a time.
 * Tiers up to the small sidecar's longest side decode from `small`, the rest from `medium`, the way a Phase 1 loader
 * would pick the smallest file on disk that covers the tier.
 */
export function createLoader({ pool, cards, renderer, maxInFlight = 8 }) {
  const capacity = cards.count;
  const wantCard = new Int32Array(capacity);
  const wantTier = new Uint8Array(capacity);
  const wantDist = new Float32Array(capacity);
  let wanted = 0;
  const inFlight = new Set();
  const stats = { decodes: 0, decodeMs: 0, failed: 0 };

  function want(card, tier, dist) {
    if (wanted < capacity) {
      wantCard[wanted] = card;
      wantTier[wanted] = tier;
      wantDist[wanted] = dist;
      wanted++;
    }
  }

  function start(card, tier) {
    const key = card * 8 + tier;
    inFlight.add(key);
    const entry = pool[cards.pool[card]];
    const longest = TIERS[tier];
    const smallLongest = entry.aspect >= 1 ? 160 : 160 / entry.aspect;
    const mediumLongest = entry.aspect >= 1 ? 480 : 480 / entry.aspect;
    const source = longest <= smallLongest ? entry.small : entry.medium;
    const target = Math.min(longest, mediumLongest);
    const width = Math.max(
      1,
      Math.round(entry.aspect >= 1 ? target : target * entry.aspect),
    );
    const height = Math.max(
      1,
      Math.round(entry.aspect >= 1 ? target / entry.aspect : target),
    );
    const began = performance.now();
    createImageBitmap(source, {
      resizeWidth: width,
      resizeHeight: height,
      resizeQuality: "medium",
    }).then(
      (bitmap) => {
        inFlight.delete(key);
        stats.decodes++;
        stats.decodeMs += performance.now() - began;
        renderer.accept(card, tier, bitmap);
      },
      () => {
        inFlight.delete(key);
        stats.failed++;
      },
    );
  }

  /** Starts the nearest wanted decodes, then forgets this frame's wants: next frame asks again for what is still missing. */
  function pump() {
    while (inFlight.size < maxInFlight && wanted > 0) {
      let best = 0;
      for (let k = 1; k < wanted; k++) {
        if (wantDist[k] < wantDist[best]) best = k;
      }
      const card = wantCard[best];
      const tier = wantTier[best];
      wanted--;
      wantCard[best] = wantCard[wanted];
      wantTier[best] = wantTier[wanted];
      wantDist[best] = wantDist[wanted];
      if (!inFlight.has(card * 8 + tier)) start(card, tier);
    }
    wanted = 0;
  }

  return {
    want,
    pump,
    idle: () => inFlight.size === 0,
    stats,
  };
}
