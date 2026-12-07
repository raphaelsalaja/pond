/**
 * Canvas2D renderer: one `drawImage` per textured card from an LRU cache of decoded ImageBitmaps held under a byte budget,
 * and swatches batched into one path per colour.
 */
import { TIERS } from "./thumbnails.mjs";

export function createCanvas2D(canvas, { cards, pool, budgetBytes, dpr }) {
  const ctx = canvas.getContext("2d", { alpha: false });
  /** key = card * 8 + tier, in least-recently-inserted order; a card seen this frame is moved to the back instead of evicted. */
  const cache = new Map();
  /** Bit t set when tier t of a card is cached, so the frame loop skips Map lookups for tiers that are not there. */
  const loaded = new Uint8Array(cards.count);
  const swatches = pool.map(() => []);
  const stats = {
    decodedBytes: 0,
    decodedBytesPeak: 0,
    evictions: 0,
    rejected: 0,
    drawImages: 0,
    swatches: 0,
  };
  let frame = 0;

  function begin(frameNumber, width, height) {
    frame = frameNumber;
    stats.drawImages = 0;
    stats.swatches = 0;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = "#101012";
    ctx.fillRect(0, 0, width, height);
  }

  function lookup(card, tier) {
    const entry = cache.get(card * 8 + tier);
    entry.used = frame;
    return entry.bitmap;
  }

  /** Draws the wanted tier, else the nearest lower then higher one, else a swatch. Returns whether the wanted tier was there. */
  function drawCard(card, x, y, w, h, tier) {
    const mask = tier < 0 ? 0 : loaded[card];
    if (mask !== 0) {
      let found = -1;
      for (let t = tier; t >= 0 && found < 0; t--)
        if (mask & (1 << t)) found = t;
      for (let t = tier + 1; t < TIERS.length && found < 0; t++) {
        if (mask & (1 << t)) found = t;
      }
      if (found >= 0) {
        ctx.drawImage(lookup(card, found), x, y, w, h);
        stats.drawImages++;
        return found >= tier;
      }
    }
    swatches[cards.pool[card]].push(x, y, w, h);
    stats.swatches++;
    return tier < 0;
  }

  function end() {
    for (const [p, rects] of swatches.entries()) {
      if (rects.length === 0) continue;
      ctx.fillStyle = pool[p].css;
      ctx.beginPath();
      for (let k = 0; k < rects.length; k += 4) {
        ctx.rect(rects[k], rects[k + 1], rects[k + 2], rects[k + 3]);
      }
      ctx.fill();
      rects.length = 0;
    }
  }

  function evict(key, entry) {
    cache.delete(key);
    entry.bitmap.close();
    stats.decodedBytes -= entry.bytes;
    loaded[Math.floor(key / 8)] &= ~(1 << (key % 8));
    stats.evictions++;
  }

  function accept(card, tier, bitmap) {
    const key = card * 8 + tier;
    if (cache.has(key)) {
      bitmap.close();
      return;
    }
    const bytes = bitmap.width * bitmap.height * 4;
    let steps = cache.size;
    for (const [oldKey, entry] of cache) {
      if (stats.decodedBytes + bytes <= budgetBytes || steps-- <= 0) break;
      if (entry.used >= frame - 1) {
        cache.delete(oldKey);
        cache.set(oldKey, entry);
      } else {
        evict(oldKey, entry);
      }
    }
    if (stats.decodedBytes + bytes > budgetBytes) {
      bitmap.close();
      stats.rejected++;
      return;
    }
    cache.set(key, { bitmap, bytes, used: frame });
    loaded[card] |= 1 << tier;
    stats.decodedBytes += bytes;
    stats.decodedBytesPeak = Math.max(
      stats.decodedBytesPeak,
      stats.decodedBytes,
    );
  }

  return {
    name: "canvas2d",
    begin,
    drawCard,
    end,
    accept,
    idle: () => true,
    stats,
    describe: () => ({ context: "2d" }),
  };
}
