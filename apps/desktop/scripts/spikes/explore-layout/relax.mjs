import { knn } from "./linalg.mjs";

/**
 * Collision relaxation: scale a projection into card units, then push overlapping cards apart.
 * One card is 1 × 1. The scale puts the median nearest-neighbour distance at `spacing` cards, so
 * dense neighbourhoods stay dense and the gaps between them grow into whitespace.
 */
export function toCardUnits(pos, n, spacing = 0.8) {
  const { distances } = knn(Float32Array.from(pos), n, 2, 1);
  const sorted = Float32Array.from(distances).sort();
  const median = sorted[Math.floor(n / 2)] || 1;
  const scale = spacing / median;
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, pos[i * 2]);
    minY = Math.min(minY, pos[i * 2 + 1]);
  }
  const out = new Float64Array(n * 2);
  for (let i = 0; i < n; i++) {
    out[i * 2] = (pos[i * 2] - minX) * scale;
    out[i * 2 + 1] = (pos[i * 2 + 1] - minY) * scale;
  }
  return out;
}

/** Share of the layout's bounding box that cards cover. */
export function fillRatio(pos, n) {
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < n; i++) {
    minX = Math.min(minX, pos[i * 2]);
    maxX = Math.max(maxX, pos[i * 2] + 1);
    minY = Math.min(minY, pos[i * 2 + 1]);
    maxY = Math.max(maxY, pos[i * 2 + 1] + 1);
  }
  return n / ((maxX - minX) * (maxY - minY));
}

export function countOverlaps(pos, n, size = 1) {
  let overlaps = 0;
  forEachClosePair(pos, n, size, () => {
    overlaps++;
  });
  return overlaps;
}

export function relax(pos, n, { size = 1, gap = 0.1, iterations = 400 } = {}) {
  const out = Float64Array.from(pos);
  const minDist = size + gap;
  for (let iter = 0; iter < iterations; iter++) {
    let moved = 0;
    forEachClosePair(out, n, minDist, (i, j, dx, dy) => {
      // Cards are squares: separate along the axis that needs the smaller push.
      const overlapX = minDist - Math.abs(dx);
      const overlapY = minDist - Math.abs(dy);
      if (overlapX <= 0 || overlapY <= 0) return;
      if (overlapX < overlapY) {
        const push =
          (overlapX / 2) * (dx === 0 ? (i < j ? -1 : 1) : Math.sign(dx));
        out[i * 2] += push;
        out[j * 2] -= push;
      } else {
        const push =
          (overlapY / 2) * (dy === 0 ? (i < j ? -1 : 1) : Math.sign(dy));
        out[i * 2 + 1] += push;
        out[j * 2 + 1] -= push;
      }
      moved++;
    });
    if (moved === 0) return { pos: out, iterations: iter };
  }
  return { pos: out, iterations };
}

const key = (x, y) => `${x},${y}`;

function forEachClosePair(pos, n, size, visit) {
  const cells = new Map();
  for (let i = 0; i < n; i++) {
    const k = key(
      Math.floor(pos[i * 2] / size),
      Math.floor(pos[i * 2 + 1] / size),
    );
    const list = cells.get(k);
    if (list) list.push(i);
    else cells.set(k, [i]);
  }
  for (let i = 0; i < n; i++) {
    const cx = Math.floor(pos[i * 2] / size);
    const cy = Math.floor(pos[i * 2 + 1] / size);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oy = -1; oy <= 1; oy++) {
        const list = cells.get(key(cx + ox, cy + oy));
        if (!list) continue;
        for (const j of list) {
          if (j <= i) continue;
          const dx = pos[i * 2] - pos[j * 2];
          const dy = pos[i * 2 + 1] - pos[j * 2 + 1];
          if (Math.abs(dx) < size && Math.abs(dy) < size) visit(i, j, dx, dy);
        }
      }
    }
  }
}
