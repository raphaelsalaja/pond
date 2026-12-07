/**
 * A small UMAP: fuzzy k-NN graph, then stochastic gradient descent in 2D with negative sampling.
 * Same objective and defaults as umap-learn (min_dist 0.1, spread 1), deterministic for a seed.
 */

const A = 1.577;
const B = 0.8951;
const clip = (v) => Math.max(-4, Math.min(4, v));

export function fuzzyGraph({ indices, distances }, n, k) {
  const weights = new Map();
  for (let i = 0; i < n; i++) {
    const rho = distances[i * k];
    const target = Math.log2(k);
    let lo = 0;
    let hi = Number.POSITIVE_INFINITY;
    let sigma = 1;
    for (let step = 0; step < 64; step++) {
      let sum = 0;
      for (let c = 0; c < k; c++) {
        sum += Math.exp(-Math.max(0, distances[i * k + c] - rho) / sigma);
      }
      if (Math.abs(sum - target) < 1e-5) break;
      if (sum > target) {
        hi = sigma;
        sigma = (lo + hi) / 2;
      } else {
        lo = sigma;
        sigma = hi === Number.POSITIVE_INFINITY ? sigma * 2 : (lo + hi) / 2;
      }
    }
    for (let c = 0; c < k; c++) {
      const j = indices[i * k + c];
      if (j < 0) continue;
      const w = Math.exp(-Math.max(0, distances[i * k + c] - rho) / sigma);
      weights.set(i * n + j, w);
    }
  }
  const heads = [];
  const tails = [];
  const values = [];
  for (const [key, w] of weights) {
    const i = Math.floor(key / n);
    const j = key % n;
    if (j < i && weights.has(j * n + i)) continue;
    const back = weights.get(j * n + i) ?? 0;
    heads.push(i);
    tails.push(j);
    values.push(w + back - w * back);
  }
  return {
    heads: Int32Array.from(heads),
    tails: Int32Array.from(tails),
    values: Float64Array.from(values),
  };
}

export function layout(graph, n, init, rng, epochs = 300, negatives = 5) {
  const pos = Float64Array.from(init);
  const { heads, tails, values } = graph;
  const max = values.reduce((m, v) => Math.max(m, v), 0);
  const perSample = Float64Array.from(values, (v) =>
    v > 0 ? max / v : Number.POSITIVE_INFINITY,
  );
  const nextSample = Float64Array.from(perSample);
  for (let epoch = 0; epoch < epochs; epoch++) {
    const alpha = 1 - epoch / epochs;
    for (let e = 0; e < heads.length; e++) {
      if (nextSample[e] > epoch) continue;
      const i = heads[e];
      const j = tails[e];
      let dx = pos[i * 2] - pos[j * 2];
      let dy = pos[i * 2 + 1] - pos[j * 2 + 1];
      let dist2 = dx * dx + dy * dy;
      if (dist2 > 0) {
        const coeff = (-2 * A * B * dist2 ** (B - 1)) / (A * dist2 ** B + 1);
        const gx = clip(coeff * dx) * alpha;
        const gy = clip(coeff * dy) * alpha;
        pos[i * 2] += gx;
        pos[i * 2 + 1] += gy;
        pos[j * 2] -= gx;
        pos[j * 2 + 1] -= gy;
      }
      nextSample[e] += perSample[e];
      for (let s = 0; s < negatives; s++) {
        const other = Math.floor(rng() * n);
        if (other === i) continue;
        dx = pos[i * 2] - pos[other * 2];
        dy = pos[i * 2 + 1] - pos[other * 2 + 1];
        dist2 = dx * dx + dy * dy;
        const coeff =
          dist2 > 0 ? (2 * B) / ((0.001 + dist2) * (A * dist2 ** B + 1)) : 0;
        pos[i * 2] += (coeff > 0 ? clip(coeff * dx) : 4) * alpha;
        pos[i * 2 + 1] += (coeff > 0 ? clip(coeff * dy) : 4) * alpha;
      }
    }
  }
  return pos;
}

/** PCA scores rescaled to a 20-unit box, the way umap-learn spreads a spectral init. */
export function initFromScores(scores, n, k) {
  const out = new Float64Array(n * 2);
  for (let axis = 0; axis < 2; axis++) {
    let max = 0;
    for (let i = 0; i < n; i++)
      max = Math.max(max, Math.abs(scores[i * k + axis]));
    for (let i = 0; i < n; i++)
      out[i * 2 + axis] = (scores[i * k + axis] / (max || 1)) * 10;
  }
  return out;
}
