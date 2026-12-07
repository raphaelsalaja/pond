/** Dense vector helpers for the Explore layout spike. Everything is Float32Array, row-major. */

export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function normalizeRows(data, n, d) {
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < d; j++) sum += data[i * d + j] ** 2;
    const inv = sum > 0 ? 1 / Math.sqrt(sum) : 0;
    for (let j = 0; j < d; j++) data[i * d + j] *= inv;
  }
  return data;
}

export function columnMean(data, n, d) {
  const mean = new Float64Array(d);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) mean[j] += data[i * d + j];
  }
  for (let j = 0; j < d; j++) mean[j] /= n;
  return mean;
}

export function subtractMean(data, n, d, mean) {
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) data[i * d + j] -= mean[j];
  }
  return data;
}

/** Top-k principal components by randomized subspace iteration. Input must be centered. */
export function pca(data, n, d, k, rng, iterations = 6) {
  const extra = Math.min(d, k + 8);
  let basis = new Float64Array(d * extra);
  for (let i = 0; i < basis.length; i++) basis[i] = rng() - 0.5;
  orthonormalize(basis, d, extra);
  const projected = new Float64Array(n * extra);
  for (let iter = 0; iter < iterations; iter++) {
    project(data, n, d, basis, extra, projected);
    basis = backProject(data, n, d, projected, extra);
    orthonormalize(basis, d, extra);
  }
  project(data, n, d, basis, extra, projected);
  const cov = new Float64Array(extra * extra);
  for (let i = 0; i < n; i++) {
    for (let a = 0; a < extra; a++) {
      const va = projected[i * extra + a];
      for (let b = a; b < extra; b++) {
        cov[a * extra + b] += va * projected[i * extra + b];
      }
    }
  }
  for (let a = 0; a < extra; a++) {
    for (let b = a; b < extra; b++) {
      cov[a * extra + b] /= n;
      cov[b * extra + a] = cov[a * extra + b];
    }
  }
  const { values, vectors } = jacobiEigen(cov, extra);
  const order = [...values.keys()].sort((a, b) => values[b] - values[a]);
  const scores = new Float32Array(n * k);
  const variances = new Float64Array(k);
  for (let c = 0; c < k; c++) {
    const col = order[c];
    variances[c] = values[col];
    for (let i = 0; i < n; i++) {
      let sum = 0;
      for (let a = 0; a < extra; a++) {
        sum += projected[i * extra + a] * vectors[a * extra + col];
      }
      scores[i * k + c] = sum;
    }
  }
  let total = 0;
  for (let i = 0; i < n * d; i++) total += data[i] ** 2;
  return { scores, variances, totalVariance: total / n };
}

function project(data, n, d, basis, k, out) {
  for (let i = 0; i < n; i++) {
    for (let c = 0; c < k; c++) {
      let sum = 0;
      for (let j = 0; j < d; j++) sum += data[i * d + j] * basis[j * k + c];
      out[i * k + c] = sum;
    }
  }
}

function backProject(data, n, d, projected, k) {
  const out = new Float64Array(d * k);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < d; j++) {
      const v = data[i * d + j];
      if (v === 0) continue;
      for (let c = 0; c < k; c++) out[j * k + c] += v * projected[i * k + c];
    }
  }
  return out;
}

function orthonormalize(basis, d, k) {
  for (let c = 0; c < k; c++) {
    for (let p = 0; p < c; p++) {
      let dot = 0;
      for (let j = 0; j < d; j++) dot += basis[j * k + c] * basis[j * k + p];
      for (let j = 0; j < d; j++) basis[j * k + c] -= dot * basis[j * k + p];
    }
    let norm = 0;
    for (let j = 0; j < d; j++) norm += basis[j * k + c] ** 2;
    norm = Math.sqrt(norm) || 1;
    for (let j = 0; j < d; j++) basis[j * k + c] /= norm;
  }
}

function jacobiEigen(matrix, size) {
  const a = Float64Array.from(matrix);
  const v = new Float64Array(size * size);
  for (let i = 0; i < size; i++) v[i * size + i] = 1;
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) off += a[p * size + q] ** 2;
    }
    if (off < 1e-18) break;
    for (let p = 0; p < size; p++) {
      for (let q = p + 1; q < size; q++) {
        const apq = a[p * size + q];
        if (Math.abs(apq) < 1e-20) continue;
        const theta = (a[q * size + q] - a[p * size + p]) / (2 * apq);
        const t =
          Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta ** 2 + 1));
        const c = 1 / Math.sqrt(t * t + 1);
        const s = t * c;
        for (let k = 0; k < size; k++) {
          const akp = a[k * size + p];
          const akq = a[k * size + q];
          a[k * size + p] = c * akp - s * akq;
          a[k * size + q] = s * akp + c * akq;
        }
        for (let k = 0; k < size; k++) {
          const apk = a[p * size + k];
          const aqk = a[q * size + k];
          a[p * size + k] = c * apk - s * aqk;
          a[q * size + k] = s * apk + c * aqk;
        }
        for (let k = 0; k < size; k++) {
          const vkp = v[k * size + p];
          const vkq = v[k * size + q];
          v[k * size + p] = c * vkp - s * vkq;
          v[k * size + q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const values = new Float64Array(size);
  for (let i = 0; i < size; i++) values[i] = a[i * size + i];
  return { values, vectors: v };
}

/** Exact k nearest neighbours by squared Euclidean distance. Returns indices and distances (not squared). */
export function knn(data, n, d, k, subset = null) {
  const rows = subset ?? [...Array(n).keys()];
  const m = rows.length;
  const indices = new Int32Array(m * k);
  const distances = new Float32Array(m * k);
  const bestD = new Float64Array(k);
  const bestI = new Int32Array(k);
  for (let a = 0; a < m; a++) {
    const i = rows[a];
    bestD.fill(Number.POSITIVE_INFINITY);
    bestI.fill(-1);
    for (let b = 0; b < m; b++) {
      if (a === b) continue;
      const j = rows[b];
      let dist = 0;
      for (let c = 0; c < d; c++) {
        const diff = data[i * d + c] - data[j * d + c];
        dist += diff * diff;
        if (dist >= bestD[k - 1]) break;
      }
      if (dist >= bestD[k - 1]) continue;
      let pos = k - 1;
      while (pos > 0 && bestD[pos - 1] > dist) {
        bestD[pos] = bestD[pos - 1];
        bestI[pos] = bestI[pos - 1];
        pos--;
      }
      bestD[pos] = dist;
      bestI[pos] = b;
    }
    for (let c = 0; c < k; c++) {
      indices[a * k + c] = bestI[c];
      distances[a * k + c] = Math.sqrt(bestD[c]);
    }
  }
  return { indices, distances };
}
