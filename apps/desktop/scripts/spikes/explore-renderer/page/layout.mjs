/** Synthetic Explore layout: clustered neighbourhoods of cards with whitespace between them, deterministic per seed. */

/** Card longest side in world units. A camera zoom of 1 draws it 200 CSS px long. */
export const CARD_SIDE = 200;
const CELL = 240;

export function rng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Grid offsets ordered by distance from the centre, so each cluster grows as a compact blob. */
function spiralOffsets(count, random) {
  const radius = Math.ceil(Math.sqrt(count)) + 2;
  const cells = [];
  for (let i = -radius; i <= radius; i++) {
    for (let j = -radius; j <= radius; j++) {
      cells.push([i, j, i * i + j * j + random() * 2]);
    }
  }
  cells.sort((a, b) => a[2] - b[2]);
  return cells.slice(0, count);
}

/**
 * Lays out `count` cards. Each card borrows the aspect ratio of its pool thumbnail and keeps it: nothing is cropped to a square.
 * Returns flat typed arrays so the frame loop allocates nothing.
 */
export function makeCards(count, poolAspects, seed = 1) {
  const random = rng(seed);
  const x = new Float32Array(count);
  const y = new Float32Array(count);
  const w = new Float32Array(count);
  const h = new Float32Array(count);
  const pool = new Int32Array(count);

  const sizes = [];
  let left = count;
  while (left > 0) {
    /** Cluster sizes from 20 to about 900, skewed small, like topics in a real Library. */
    const size = Math.min(left, Math.round(20 + 880 * random() ** 3));
    sizes.push(size);
    left -= size;
  }
  /**
   * Shelf-packs clusters, largest first, into rows about as wide as the whole map is tall, with two empty cells
   * between neighbourhoods: dense regions separated by whitespace, as the epic describes.
   */
  const GAP = 2 * CELL;
  const side = (size) => (Math.ceil(Math.sqrt(size)) + 1) * CELL;
  const totalArea = sizes.reduce(
    (sum, size) => sum + (side(size) + GAP) ** 2,
    0,
  );
  const rowWidth = Math.sqrt(totalArea) * 1.4;
  const placed = sizes
    .map((size, order) => ({ size, order }))
    .sort((a, b) => b.size - a.size);
  let rowX = 0;
  let rowY = 0;
  let rowHeight = 0;
  for (const cluster of placed) {
    const s = side(cluster.size);
    if (rowX > 0 && rowX + s > rowWidth) {
      rowX = 0;
      rowY += rowHeight + GAP;
      rowHeight = 0;
    }
    cluster.x = rowX + s / 2 + (random() - 0.5) * GAP * 0.5;
    cluster.y = rowY + s / 2 + (random() - 0.5) * GAP * 0.5;
    rowX += s + GAP;
    rowHeight = Math.max(rowHeight, s);
  }
  placed.sort((a, b) => a.order - b.order);

  let index = 0;
  for (const { size, x: centerX, y: centerY } of placed) {
    for (const [i, j] of spiralOffsets(size, random)) {
      const p = index % poolAspects.length;
      const aspect = poolAspects[p];
      const cw = aspect >= 1 ? CARD_SIDE : CARD_SIDE * aspect;
      const ch = aspect >= 1 ? CARD_SIDE / aspect : CARD_SIDE;
      x[index] = centerX + i * CELL - cw / 2 + (random() - 0.5) * 16;
      y[index] = centerY + j * CELL - ch / 2 + (random() - 0.5) * 16;
      w[index] = cw;
      h[index] = ch;
      pool[index] = p;
      index++;
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < count; i++) {
    minX = Math.min(minX, x[i]);
    minY = Math.min(minY, y[i]);
    maxX = Math.max(maxX, x[i] + w[i]);
    maxY = Math.max(maxY, y[i] + h[i]);
  }
  return {
    count,
    x,
    y,
    w,
    h,
    pool,
    clusters: sizes.length,
    bounds: { minX, minY, maxX, maxY },
  };
}
