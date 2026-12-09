/**
 * The numbers behind Explore's semantic map, ported from the #1062 layout spike: PCA, exact k-NN, a small UMAP, a
 * similarity Procrustes fit, and a grid that gives each card the free cell nearest its target. Everything is
 * deterministic for a seed and works on flat typed arrays, so a 100,000-card map allocates a handful of buffers.
 */

export function mulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

/** Scales `out` to unit length in place; a zero vector stays zero. Returns false for a zero vector. */
export function normalize(out: Float32Array): boolean {
  let sum = 0;
  for (const value of out) sum += value * value;
  if (sum <= 0) return false;
  const inv = 1 / Math.sqrt(sum);
  for (let j = 0; j < out.length; j++) out[j] = (out[j] ?? 0) * inv;
  return true;
}

/** A projection to principal axes: subtract `mean`, then multiply by the d × k `basis`, column c at `basis[j * k + c]`. */
export interface Projection {
  mean: Float32Array;
  basis: Float32Array;
}

/** Principal axes of the rows of `data` (n × d). */
export function pca(
  data: Float32Array,
  n: number,
  d: number,
  k: number,
  rng: () => number,
  iterations = 5,
): Projection {
  const mean = new Float32Array(d);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++)
      mean[j] = (mean[j] ?? 0) + (data[i * d + j] ?? 0);
  }
  for (let j = 0; j < d; j++) mean[j] = (mean[j] ?? 0) / Math.max(1, n);
  const centred = new Float32Array(n * d);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) {
      centred[i * d + j] = (data[i * d + j] ?? 0) - (mean[j] ?? 0);
    }
  }
  /** Randomized subspace iteration with a few spare columns, then an exact eigen-solve in that small subspace. */
  const extra = Math.min(d, k + 8);
  let subspace: Float64Array = new Float64Array(d * extra);
  for (let i = 0; i < subspace.length; i++) subspace[i] = rng() - 0.5;
  orthonormalize(subspace, d, extra);
  const projected = new Float64Array(n * extra);
  for (let iter = 0; iter < iterations; iter++) {
    project(centred, n, d, subspace, extra, projected);
    subspace = backProject(centred, n, d, projected, extra);
    orthonormalize(subspace, d, extra);
  }
  project(centred, n, d, subspace, extra, projected);
  const cov = new Float64Array(extra * extra);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < extra; a++) {
      const va = projected[i * extra + a] ?? 0;
      for (let b = a; b < extra; b++) {
        cov[a * extra + b] =
          (cov[a * extra + b] ?? 0) + va * (projected[i * extra + b] ?? 0);
      }
    }
  }
  for (let a = 0; a < extra; a++) {
    for (let b = a; b < extra; b++)
      cov[b * extra + a] = cov[a * extra + b] ?? 0;
  }
  const { values, vectors } = jacobiEigen(cov, extra);
  const order = [...values.keys()].sort(
    (a, b) => (values[b] ?? 0) - (values[a] ?? 0),
  );
  const basis = new Float32Array(d * k);
  for (let c = 0; c < k; c++) {
    const col = order[c] ?? c;
    for (let j = 0; j < d; j++) {
      let sum = 0;
      for (let a = 0; a < extra; a++) {
        sum += (subspace[j * extra + a] ?? 0) * (vectors[a * extra + col] ?? 0);
      }
      basis[j * k + c] = sum;
    }
  }
  return { mean, basis };
}

/** Writes `(vector - mean) · basis` into `out` (length k). */
export function projectOne(
  vector: Float32Array,
  mean: Float32Array,
  basis: Float32Array,
  k: number,
  out: Float32Array,
): void {
  out.fill(0);
  for (let j = 0; j < vector.length; j++) {
    const value = (vector[j] ?? 0) - (mean[j] ?? 0);
    if (value === 0) continue;
    const row = j * k;
    for (let c = 0; c < k; c++)
      out[c] = (out[c] ?? 0) + value * (basis[row + c] ?? 0);
  }
}

function project(
  data: Float32Array,
  n: number,
  d: number,
  basis: Float64Array,
  k: number,
  out: Float64Array,
): void {
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < k; c++) {
      let sum = 0;
      for (let j = 0; j < d; j++)
        sum += (data[i * d + j] ?? 0) * (basis[j * k + c] ?? 0);
      out[i * k + c] = sum;
    }
  }
}

function backProject(
  data: Float32Array,
  n: number,
  d: number,
  projected: Float64Array,
  k: number,
): Float64Array {
  const out = new Float64Array(d * k);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) {
      const value = data[i * d + j] ?? 0;
      if (value === 0) continue;
      for (let c = 0; c < k; c++) {
        out[j * k + c] =
          (out[j * k + c] ?? 0) + value * (projected[i * k + c] ?? 0);
      }
    }
  }
  return out;
}

function orthonormalize(basis: Float64Array, d: number, k: number): void {
  for (let c = 0; c < k; c++) {
    for (let p = 0; p < c; p++) {
      let dot = 0;
      for (let j = 0; j < d; j++)
        dot += (basis[j * k + c] ?? 0) * (basis[j * k + p] ?? 0);
      for (let j = 0; j < d; j++) {
        basis[j * k + c] =
          (basis[j * k + c] ?? 0) - dot * (basis[j * k + p] ?? 0);
      }
    }
    let norm = 0;
    for (let j = 0; j < d; j++) norm += (basis[j * k + c] ?? 0) ** 2;
    norm = Math.sqrt(norm) || 1;
    for (let j = 0; j < d; j++)
      basis[j * k + c] = (basis[j * k + c] ?? 0) / norm;
  }
}

/** Eigenvalues of a symmetric matrix, and its eigenvectors as columns of `vectors`. */
interface Eigen {
  values: Float64Array;
  vectors: Float64Array;
}

function jacobiEigen(matrix: Float64Array, size: number): Eigen {
  const a = Float64Array.from(matrix);
  const v = new Float64Array(size * size);
  for (let i = 0; i < size; i++) v[i * size + i] = 1;
  const at = (i: number) => a[i] ?? 0;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) off += at(p * size + q) ** 2;
    }
    if (off < 1e-18) break;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) {
        const apq = at(p * size + q);
        if (Math.abs(apq) < 1e-20) continue;
        const theta = (at(q * size + q) - at(p * size + p)) / (2 * apq);
        const t =
          Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta ** 2 + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let r = 0; r < size; r++) {
          const arp = at(r * size + p);
          const arq = at(r * size + q);
          a[r * size + p] = c * arp - s * arq;
          a[r * size + q] = s * arp + c * arq;
        }
        for (let r = 0; r < size; r++) {
          const apr = at(p * size + r);
          const aqr = at(q * size + r);
          a[p * size + r] = c * apr - s * aqr;
          a[q * size + r] = s * apr + c * aqr;
        }
        for (let r = 0; r < size; r++) {
          const vrp = v[r * size + p] ?? 0;
          const vrq = v[r * size + q] ?? 0;
          v[r * size + p] = c * vrp - s * vrq;
          v[r * size + q] = s * vrp + c * vrq;
        }
      }
    }
  }
  const values = new Float64Array(size);
  for (let i = 0; i < size; i++) values[i] = at(i * size + i);
  return { values, vectors: v };
}

/**
 * The `k` rows of `base` (m × d) nearest `query`, written into `indices` and `distances` (Euclidean), nearest first.
 * `skip` leaves one row out, for a point's neighbours among its own set. Partial sums stop early once a row can't win.
 */
export function nearest(
  query: Float32Array,
  queryOffset: number,
  base: Float32Array,
  m: number,
  d: number,
  k: number,
  indices: Int32Array,
  distances: Float32Array,
  skip = -1,
): number {
  let found = 0;
  let worst = Number.POSITIVE_INFINITY;
  for (let b = 0; b < m; b++) {
    if (b === skip) continue;
    let dist = 0;
    const row = b * d;
    for (let c = 0; c < d; c++) {
      const diff = (query[queryOffset + c] ?? 0) - (base[row + c] ?? 0);
      dist += diff * diff;
      if (found === k && dist >= worst) break;
    }
    if (found === k && dist >= worst) continue;
    let pos = found < k ? found++ : k - 1;
    while (pos > 0 && (distances[pos - 1] ?? 0) > dist) {
      distances[pos] = distances[pos - 1] ?? 0;
      indices[pos] = indices[pos - 1] ?? 0;
      pos--;
    }
    distances[pos] = dist;
    indices[pos] = b;
    if (found === k) worst = distances[k - 1] ?? 0;
  }
  for (let c = 0; c < found; c++) distances[c] = Math.sqrt(distances[c] ?? 0);
  return found;
}

/** UMAP's curve for min_dist 0.1 and spread 1, the umap-learn defaults the spike used. */
const A = 1.577;
const B = 0.8951;
const clip4 = (v: number) => Math.max(-4, Math.min(4, v));

/**
 * A small UMAP over `points` (n × d): a fuzzy 15-NN graph, then stochastic gradient descent in 2D with negative
 * sampling. Returns n × 2 positions.
 */
export function umap(
  points: Float32Array,
  n: number,
  d: number,
  rng: () => number,
  {
    neighbours = 15,
    epochs = n > 2000 ? 200 : 400,
    negatives = 5,
    init,
    rate = 1,
  }: {
    neighbours?: number;
    epochs?: number;
    negatives?: number;
    init?: Float64Array;
    /** Starting step size; below 1 refines `init` rather than laying the points out afresh. */
    rate?: number;
  } = {},
): Float64Array {
  const k = Math.min(neighbours, n - 1);
  const pos = new Float64Array(n * 2);
  if (k < 1) return pos;
  const indices = new Int32Array(n * k);
  const distances = new Float32Array(n * k);
  const rowIndices = new Int32Array(k);
  const rowDistances = new Float32Array(k);
  for (let i = 0; i < n; i++) {
    nearest(points, i * d, points, n, d, k, rowIndices, rowDistances, i);
    indices.set(rowIndices, i * k);
    distances.set(rowDistances, i * k);
  }
  /** Fuzzy membership per directed edge, then the probabilistic union of both directions. */
  const weights = new Map<number, number>();
  const target = Math.log2(k);
  for (let i = 0; i < n; i++) {
    const rho = distances[i * k] ?? 0;
    let lo = 0;
    let hi = Number.POSITIVE_INFINITY;
    let sigma = 1;
    for (let step = 0; step < 64; step++) {
      let sum = 0;
      for (let c = 0; c < k; c++) {
        sum += Math.exp(
          -Math.max(0, (distances[i * k + c] ?? 0) - rho) / sigma,
        );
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
      const j = indices[i * k + c] ?? 0;
      weights.set(
        i * n + j,
        Math.exp(-Math.max(0, (distances[i * k + c] ?? 0) - rho) / sigma),
      );
    }
  }
  const heads: Array<number> = [];
  const tails: Array<number> = [];
  const values: Array<number> = [];
  for (const [key, w] of weights) {
    const i = Math.floor(key / n);
    const j = key % n;
    if (j < i && weights.has(j * n + i)) continue;
    const back = weights.get(j * n + i) ?? 0;
    heads.push(i);
    tails.push(j);
    values.push(w + back - w * back);
  }

  /**
   * Start from `init` when given (a previous map, so a new model keeps its arrangement), else from the first two principal
   * axes. Either way the start is spread over a 20-unit box, as umap-learn does.
   */
  if (init) {
    pos.set(init.subarray(0, n * 2));
  } else {
    const { mean, basis } = pca(points, n, d, 2, rng, 3);
    const scratch = new Float32Array(2);
    const row = new Float32Array(d);
    for (let i = 0; i < n; i++) {
      row.set(points.subarray(i * d, i * d + d));
      projectOne(row, mean, basis, 2, scratch);
      pos[i * 2] = scratch[0] ?? 0;
      pos[i * 2 + 1] = scratch[1] ?? 0;
    }
  }
  let reach = 0;
  for (const value of pos) reach = Math.max(reach, Math.abs(value));
  for (let i = 0; i < pos.length; i++)
    pos[i] = ((pos[i] ?? 0) / (reach || 1)) * 10;

  const max = values.reduce((m, v) => Math.max(m, v), 0);
  const perSample = Float64Array.from(values, (v) =>
    v > 0 ? max / v : Number.POSITIVE_INFINITY,
  );
  const nextSample = Float64Array.from(perSample);
  const at = (i: number) => pos[i] ?? 0;
  for (let epoch = 0; epoch < epochs; epoch++) {
    const alpha = rate * (1 - epoch / epochs);
    for (const [e, i] of heads.entries()) {
      if ((nextSample[e] ?? 0) > epoch) continue;
      const j = tails[e] ?? 0;
      let dx = at(i * 2) - at(j * 2);
      let dy = at(i * 2 + 1) - at(j * 2 + 1);
      let dist2 = dx * dx + dy * dy;
      if (dist2 > 0) {
        const coeff = (-2 * A * B * dist2 ** (B - 1)) / (A * dist2 ** B + 1);
        const gx = clip4(coeff * dx) * alpha;
        const gy = clip4(coeff * dy) * alpha;
        pos[i * 2] = at(i * 2) + gx;
        pos[i * 2 + 1] = at(i * 2 + 1) + gy;
        pos[j * 2] = at(j * 2) - gx;
        pos[j * 2 + 1] = at(j * 2 + 1) - gy;
      }
      nextSample[e] = (nextSample[e] ?? 0) + (perSample[e] ?? 0);
      for (let s = 0; s < negatives; s++) {
        const other = Math.floor(rng() * n);
        if (other === i) continue;
        dx = at(i * 2) - at(other * 2);
        dy = at(i * 2 + 1) - at(other * 2 + 1);
        dist2 = dx * dx + dy * dy;
        const coeff =
          dist2 > 0 ? (2 * B) / ((0.001 + dist2) * (A * dist2 ** B + 1)) : 0;
        pos[i * 2] = at(i * 2) + (coeff > 0 ? clip4(coeff * dx) : 4) * alpha;
        pos[i * 2 + 1] =
          at(i * 2 + 1) + (coeff > 0 ? clip4(coeff * dy) : 4) * alpha;
      }
    }
  }
  return pos;
}

/** Maps a point by `x' = a·x + b·y + tx`, `y' = c·x + d·y + ty`. */
export interface Similarity {
  a: number;
  b: number;
  c: number;
  d: number;
  tx: number;
  ty: number;
}

/**
 * The rotation, uniform scale and translation (a reflection allowed, since a fresh UMAP can come out mirrored) that
 * best maps the points `from` onto `to` in least squares. Both are flat x, y pairs of the same length.
 */
export function fitSimilarity(
  from: Float64Array,
  to: Float64Array,
): Similarity {
  const n = Math.floor(Math.min(from.length, to.length) / 2);
  let fx = 0;
  let fy = 0;
  let tx = 0;
  let ty = 0;
  for (let i = 0; i < n; i++) {
    fx += from[i * 2] ?? 0;
    fy += from[i * 2 + 1] ?? 0;
    tx += to[i * 2] ?? 0;
    ty += to[i * 2 + 1] ?? 0;
  }
  fx /= Math.max(1, n);
  fy /= Math.max(1, n);
  tx /= Math.max(1, n);
  ty /= Math.max(1, n);
  /** Sums for the proper rotation (dot, cross) and the norm of the centred source. */
  let dot = 0;
  let cross = 0;
  let mirroredDot = 0;
  let mirroredCross = 0;
  let norm = 0;
  for (let i = 0; i < n; i++) {
    const x = (from[i * 2] ?? 0) - fx;
    const y = (from[i * 2 + 1] ?? 0) - fy;
    const u = (to[i * 2] ?? 0) - tx;
    const v = (to[i * 2 + 1] ?? 0) - ty;
    dot += x * u + y * v;
    cross += x * v - y * u;
    mirroredDot += -x * u + y * v;
    mirroredCross += -x * v - y * u;
    norm += x * x + y * y;
  }
  const fit = Math.hypot(dot, cross);
  const mirroredFit = Math.hypot(mirroredDot, mirroredCross);
  const mirrored = mirroredFit > fit;
  const scale = norm > 0 ? Math.max(fit, mirroredFit) / norm : 1;
  const angle = mirrored
    ? Math.atan2(mirroredCross, mirroredDot)
    : Math.atan2(cross, dot);
  const cos = Math.cos(angle) * scale;
  const sin = Math.sin(angle) * scale;
  /** With a mirror, x is negated before rotating. */
  const a = mirrored ? -cos : cos;
  const b = -sin;
  const c = mirrored ? -sin : sin;
  const d = cos;
  return { a, b, c, d, tx: tx - (a * fx + b * fy), ty: ty - (c * fx + d * fy) };
}

export function applySimilarity(t: Similarity, points: Float64Array): void {
  for (let i = 0; i < points.length; i += 2) {
    const x = points[i] ?? 0;
    const y = points[i + 1] ?? 0;
    points[i] = t.a * x + t.b * y + t.tx;
    points[i + 1] = t.c * x + t.d * y + t.ty;
  }
}

const OFFSET = 1 << 20;
const cellKey = (col: number, row: number) =>
  (col + OFFSET) * (OFFSET * 2) + (row + OFFSET);

/** Which grid cells hold a card. A cell is one card plus its gap; every card owns exactly one. */
export class Occupancy {
  private readonly taken = new Set<number>();
  /**
   * For a centre cell, how many rings around it were full when last searched. Cells are only taken between releases, so
   * those rings stay full and the next search from that centre starts past them. Cards in a dense neighbourhood share
   * centres, and without this each one would walk every full ring again.
   */
  private readonly full = new Map<number, number>();

  has(col: number, row: number): boolean {
    return this.taken.has(cellKey(col, row));
  }

  take(col: number, row: number): void {
    this.taken.add(cellKey(col, row));
  }

  release(col: number, row: number): void {
    this.taken.delete(cellKey(col, row));
    this.full.clear();
  }

  /**
   * Takes and returns the free cell nearest the point (x, y), searching square rings outward. The first ring with a free
   * cell may not hold the nearest one, so one more ring is checked before choosing.
   */
  takeNearest(x: number, y: number): [number, number] {
    /** Adding 0 turns -0 into 0, so a cell always reads back the same. */
    const cx = Math.round(x) + 0;
    const cy = Math.round(y) + 0;
    const centre = cellKey(cx, cy);
    let best: [number, number] | null = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    let lastRing = Number.POSITIVE_INFINITY;
    let firstFree = -1;
    for (let ring = this.full.get(centre) ?? 0; ring <= lastRing; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        const edge = dx === -ring || dx === ring;
        for (let dy = -ring; dy <= ring; dy += edge ? 1 : 2 * ring) {
          const col = cx + dx;
          const row = cy + dy;
          if (this.has(col, row)) continue;
          if (firstFree < 0) firstFree = ring;
          const distance = (col - x) ** 2 + (row - y) ** 2;
          if (distance < bestDistance) {
            bestDistance = distance;
            best = [col, row];
          }
        }
      }
      if (best && lastRing === Number.POSITIVE_INFINITY) lastRing = ring + 1;
    }
    if (firstFree > 0) this.full.set(centre, firstFree);
    const [col, row] = best ?? [cx, cy];
    this.take(col, row);
    return [col, row];
  }
}
