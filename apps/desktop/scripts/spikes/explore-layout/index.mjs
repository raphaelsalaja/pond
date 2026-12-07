/**
 * Explore layout spike (#1025): projects a Library's EmbeddingGemma vectors into 2D, relaxes card
 * collisions, and scores whether neighbourhoods follow Source, topic or look.
 *
 * Run on a COPY of a Library index, never the live file:
 *   node apps/desktop/scripts/spikes/explore-layout/index.mjs --db=<copy.db> --out=<folder outside the repo>
 *
 * Writes metrics.json (aggregates only), maps/*.png and clusters-*.md. The maps and cluster notes
 * show the Library's own content, so keep --out outside the repository.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import {
  columnMean,
  knn,
  mulberry32,
  normalizeRows,
  pca,
  subtractMean,
} from "./linalg.mjs";
import { countOverlaps, fillRatio, relax, toCardUnits } from "./relax.mjs";
import {
  blurhashAverage,
  blurhashTile,
  createCanvas,
  drawTile,
  fillRect,
  fitter,
  OTHER,
  PALETTE,
  savePng,
} from "./render.mjs";
import { fuzzyGraph, initFromScores, layout } from "./umap.mjs";

const DIM = 768;
const K = 15;
const PCA_DIMS = 50;

const option = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const dbPath = option("db");
const outDir = option("out");
const seed = Number(option("seed") ?? 1);
const spacing = Number(option("spacing") ?? 0.8);
if (!dbPath || !outDir) {
  console.error(
    "Usage: index.mjs --db=<copy of a Library index> --out=<folder outside the repo>",
  );
  process.exit(1);
}
const resolvedDb = path.resolve(dbPath);
if (
  resolvedDb.includes(`${path.sep}Application Support${path.sep}Pond`) ||
  resolvedDb.includes(".pond")
) {
  console.error(
    "Refusing to read a live Library index. Copy the .db file somewhere else first.",
  );
  process.exit(1);
}
const repoRoot = path.resolve(import.meta.dirname, "../../../../..");
if (path.resolve(outDir).startsWith(repoRoot)) {
  console.error(
    "--out must be outside the repository: the maps show Library content.",
  );
  process.exit(1);
}
mkdirSync(path.join(outDir, "maps"), { recursive: true });

const started = performance.now();
const log = (message) =>
  console.log(
    `[${((performance.now() - started) / 1000).toFixed(1)}s] ${message}`,
  );

// ---------------------------------------------------------------- load

const db = new DatabaseSync(resolvedDb, { readOnly: true });
const total = db
  .prepare("SELECT count(*) AS n FROM saves WHERE deleted_at IS NULL")
  .get().n;
const coverage = {
  saves: total,
  textTableRows: db
    .prepare("SELECT count(*) AS n FROM save_text_vec_rowids")
    .get().n,
  clipTableRows: db
    .prepare("SELECT count(*) AS n FROM save_clip_vec_rowids")
    .get().n,
  textModels: db
    .prepare(
      "SELECT embedding_model AS model, count(*) AS n FROM saves WHERE embedding IS NOT NULL AND deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC",
    )
    .all(),
  clipModels: db
    .prepare(
      "SELECT clip_model AS model, count(*) AS n FROM saves WHERE clip_embedding IS NOT NULL AND deleted_at IS NULL GROUP BY 1 ORDER BY 2 DESC",
    )
    .all(),
};

/** Only EmbeddingGemma vectors share a space; the tables also still hold older-model rows. */
const isGemma = (model, task) =>
  (model ?? "").includes("embeddinggemma") && (model ?? "").includes(task);
const isTextGemma = (model) => isGemma(model, ":document:768:");
const isClipGemma = (model) => isGemma(model, ":media:768:");

const rows = db
  .prepare(
    `SELECT s.id, s.source, s.media_type AS mediaType, s.title, s.caption, s.description,
            s.embedding, s.embedding_model AS textModel, s.clip_embedding AS clip, s.clip_model AS clipModel,
            s.blurhash, s.suggested_tags AS tags,
            (SELECT group_concat(folder_id) FROM save_folders f WHERE f.save_id = s.id) AS folders
       FROM saves s WHERE s.deleted_at IS NULL`,
  )
  .all();
db.close();

const parseVec = (raw) => {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) && v.length === DIM ? v : null;
  } catch {
    return null;
  }
};

const saves = [];
for (const row of rows) {
  const text = isTextGemma(row.textModel) ? parseVec(row.embedding) : null;
  const clip = isClipGemma(row.clipModel) ? parseVec(row.clip) : null;
  if (!text && !clip) continue;
  let tags = [];
  try {
    tags = row.tags ? JSON.parse(row.tags) : [];
  } catch {
    // Unparseable suggested tags count as none.
  }
  saves.push({
    id: row.id,
    source: row.source ?? "unknown",
    mediaType: row.mediaType ?? "unknown",
    label: (row.title || row.caption || row.description || "")
      .replaceAll(/\s+/g, " ")
      .slice(0, 90),
    text,
    clip,
    blurhash: row.blurhash,
    tags: new Set(tags),
    folders: new Set(row.folders ? row.folders.split(",") : []),
  });
}
coverage.withGemmaText = saves.filter((s) => s.text).length;
coverage.withGemmaClip = saves.filter((s) => s.clip).length;
coverage.withBoth = saves.filter((s) => s.text && s.clip).length;
coverage.textOnly = saves.filter((s) => s.text && !s.clip).length;
coverage.clipOnly = saves.filter((s) => !s.text && s.clip).length;
coverage.withNeither = total - saves.length;
log(
  `loaded ${total} Saves, ${saves.length} with an EmbeddingGemma vector, ${coverage.withBoth} with both`,
);

// Average colour from the blurhash DC term, in CIELAB, as the "look" label.
for (const save of saves) save.lab = blurhashLab(save.blurhash);

// ---------------------------------------------------------------- vectors

function matrix(list, pick, dims = DIM) {
  const out = new Float32Array(list.length * dims);
  list.forEach((s, i) => out.set(pick(s), i * dims));
  return out;
}

/** Modality means come from every Save that has that modality, not just the subset in a run. */
const textAll = matrix(
  saves.filter((s) => s.text),
  (s) => s.text,
);
const clipAll = matrix(
  saves.filter((s) => s.clip),
  (s) => s.clip,
);
normalizeRows(textAll, coverage.withGemmaText, DIM);
normalizeRows(clipAll, coverage.withGemmaClip, DIM);
const textMean = columnMean(textAll, coverage.withGemmaText, DIM);
const clipMean = columnMean(clipAll, coverage.withGemmaClip, DIM);
log(
  `modality means: |text| ${norm(textMean).toFixed(3)}, |clip| ${norm(clipMean).toFixed(3)}, cos(text, clip mean) ${cosine(textMean, clipMean).toFixed(3)}`,
);
coverage.textMeanNorm = norm(textMean);
coverage.clipMeanNorm = norm(clipMean);

const unit = (v) => {
  const out = Float32Array.from(v);
  normalizeRows(out, 1, out.length);
  return out;
};
const centered = (v, mean) => unit(Float32Array.from(v, (x, j) => x - mean[j]));
const add = (a, b) => unit(Float32Array.from(a, (x, j) => x + b[j]));

/**
 * Per-Source means of the modality-centred vectors, shrunk toward zero for small Sources
 * (sum / (count + 50)), to test whether removing a Source's offset removes its island.
 */
function sourceMeans(pick, mean) {
  const sums = new Map();
  for (const s of saves) {
    const v = pick(s);
    if (!v) continue;
    const entry = sums.get(s.source) ?? {
      sum: new Float64Array(DIM),
      count: 0,
    };
    const c = centered(v, mean);
    for (let j = 0; j < DIM; j++) entry.sum[j] += c[j];
    entry.count++;
    sums.set(s.source, entry);
  }
  return new Map(
    [...sums].map(([source, { sum, count }]) => [
      source,
      sum.map((x) => x / (count + 50)),
    ]),
  );
}
const textSourceMean = sourceMeans((s) => s.text, textMean);
const clipSourceMean = sourceMeans((s) => s.clip, clipMean);
const sourceCentred = (v, mean, bySource, source) => {
  const c = centered(v, mean);
  const offset = bySource.get(source);
  return unit(Float32Array.from(c, (x, j) => x - offset[j]));
};

const both = saves.filter((s) => s.text && s.clip);
const VARIANTS = [
  {
    key: "text",
    label: "Text only",
    list: both,
    dims: DIM,
    vec: (s) => unit(s.text),
  },
  {
    key: "clip",
    label: "Clip only",
    list: both,
    dims: DIM,
    vec: (s) => unit(s.clip),
  },
  {
    key: "concat",
    label: "Naive concatenation",
    list: both,
    dims: DIM * 2,
    vec: (s) => {
      const out = new Float32Array(DIM * 2);
      out.set(unit(s.text), 0);
      out.set(unit(s.clip), DIM);
      return out;
    },
  },
  {
    key: "fused-raw",
    label: "Fused, not centred",
    list: both,
    dims: DIM,
    vec: (s) => add(unit(s.text), unit(s.clip)),
  },
  {
    key: "fused",
    label: "Fused, modality mean-centred",
    list: both,
    dims: DIM,
    vec: (s) => add(centered(s.text, textMean), centered(s.clip, clipMean)),
  },
  {
    key: "fused-source",
    label: "Fused, modality and Source mean-centred",
    list: both,
    dims: DIM,
    vec: (s) =>
      add(
        sourceCentred(s.text, textMean, textSourceMean, s.source),
        sourceCentred(s.clip, clipMean, clipSourceMean, s.source),
      ),
  },
  {
    key: "union-fused-raw",
    label: "All Saves, fused not centred, one vector when the other is missing",
    list: saves,
    dims: DIM,
    vec: (s) =>
      s.text && s.clip
        ? add(unit(s.text), unit(s.clip))
        : unit(s.text ?? s.clip),
  },
  {
    key: "union-fused",
    label:
      "All Saves, fused mean-centred, one vector when the other is missing",
    list: saves,
    dims: DIM,
    vec: (s) =>
      s.text && s.clip
        ? add(centered(s.text, textMean), centered(s.clip, clipMean))
        : s.text
          ? centered(s.text, textMean)
          : centered(s.clip, clipMean),
  },
];

// ---------------------------------------------------------------- run

const results = {};
const layouts = {};
for (const variant of VARIANTS) {
  const n = variant.list.length;
  const data = matrix(variant.list, variant.vec, variant.dims);
  const rng = mulberry32(seed);
  const mean = columnMean(data, n, variant.dims);
  subtractMean(data, n, variant.dims, mean);
  const { scores } = pca(data, n, variant.dims, PCA_DIMS, rng);
  const high = knn(scores, n, PCA_DIMS, K);
  const graph = fuzzyGraph(high, n, K);
  const projected = layout(graph, n, initFromScores(scores, n, PCA_DIMS), rng);
  const cards = toCardUnits(projected, n, spacing);
  const overlapsBefore = countOverlaps(cards, n);
  const relaxed = relax(cards, n);
  const overlapsAfter = countOverlaps(relaxed.pos, n);
  let moved = 0;
  for (let i = 0; i < n; i++) {
    moved += Math.hypot(
      relaxed.pos[i * 2] - cards[i * 2],
      relaxed.pos[i * 2 + 1] - cards[i * 2 + 1],
    );
  }
  const low = knn(Float32Array.from(relaxed.pos), n, 2, K);
  const lowBefore = knn(Float32Array.from(cards), n, 2, K);
  layouts[variant.key] = {
    pos: relaxed.pos,
    low,
    high,
    scores,
    list: variant.list,
  };
  results[variant.key] = {
    label: variant.label,
    saves: n,
    relaxation: {
      overlapsBefore,
      overlapsAfter,
      iterations: relaxed.iterations,
      meanShiftCards: moved / n,
      neighbourKeptThroughRelaxation: recall(lowBefore.indices, low.indices, n),
      fill: fillRatio(relaxed.pos, n),
    },
    neighbourRecallBeforeRelaxation: recall(high.indices, lowBefore.indices, n),
    neighbourRecall: recall(high.indices, low.indices, n),
    sourceInVectorSpace: labelScores(variant.list, high.indices).source,
    ...labelScores(variant.list, low.indices),
    clusters: clusterScores(variant.list, relaxed.pos, variant.key),
  };
  log(
    `${variant.key}: n=${n} source lift ${results[variant.key].source.lift.toFixed(2)}, recall ${results[variant.key].neighbourRecall.toFixed(3)}`,
  );
  drawMaps(variant, relaxed.pos);
}

// How well each 2D map keeps the pure text and pure clip neighbourhoods (same Saves in every run).
for (const key of [
  "text",
  "clip",
  "concat",
  "fused-raw",
  "fused",
  "fused-source",
]) {
  const n = layouts[key].list.length;
  results[key].keepsTextNeighbours = recall(
    layouts.text.high.indices,
    layouts[key].low.indices,
    n,
  );
  results[key].keepsClipNeighbours = recall(
    layouts.clip.high.indices,
    layouts[key].low.indices,
    n,
  );
}

// Does a Save with one vector sit apart from Saves with both? Same-coverage neighbour rate vs chance.
for (const key of ["union-fused-raw", "union-fused"]) {
  const { list, low } = layouts[key];
  results[key].coverageIsland = {};
  for (const kind of ["text", "clip"]) {
    const members = list
      .map((s, i) => (coverageOf(s) === kind ? i : -1))
      .filter((i) => i >= 0);
    let same = 0;
    for (const i of members) {
      for (let c = 0; c < K; c++)
        same += coverageOf(list[low.indices[i * K + c]]) === kind ? 1 : 0;
    }
    const observed = same / (members.length * K);
    const chance = (members.length - 1) / (list.length - 1);
    results[key].coverageIsland[kind] = {
      saves: members.length,
      observed,
      chance,
      lift: observed / chance,
    };
  }
}

results.placement = placementExperiment();
writeFileSync(
  path.join(outDir, "metrics.json"),
  `${JSON.stringify({ seed, coverage, results }, null, 2)}\n`,
);
writeGallery();
log(`wrote ${path.join(outDir, "metrics.json")}`);
printSummary();

// ---------------------------------------------------------------- metrics

function recall(reference, candidate, n) {
  let hits = 0;
  for (let i = 0; i < n; i++) {
    const want = new Set(reference.subarray(i * K, i * K + K));
    for (let c = 0; c < K; c++) if (want.has(candidate[i * K + c])) hits++;
  }
  return hits / (n * K);
}

function labelScores(list, neighbours) {
  const n = list.length;
  const rng = mulberry32(seed + 7);
  const sourceCount = new Map();
  for (const s of list)
    sourceCount.set(s.source, (sourceCount.get(s.source) ?? 0) + 1);
  let sameSource = 0;
  let sourceChance = 0;
  const folderIdx = list
    .map((s, i) => (s.folders.size > 0 ? i : -1))
    .filter((i) => i >= 0);
  let folderPairs = 0;
  let folderSame = 0;
  let folderChancePairs = 0;
  let folderChanceSame = 0;
  let tagNeighbour = 0;
  let tagNeighbourPairs = 0;
  let labNeighbour = 0;
  let labNeighbourPairs = 0;
  for (let i = 0; i < n; i++) {
    const a = list[i];
    sourceChance += (sourceCount.get(a.source) - 1) / (n - 1);
    for (let c = 0; c < K; c++) {
      const b = list[neighbours[i * K + c]];
      if (b.source === a.source) sameSource++;
      if (a.folders.size && b.folders.size) {
        folderPairs++;
        if (shares(a.folders, b.folders)) folderSame++;
      }
      if (a.tags.size && b.tags.size) {
        tagNeighbour += jaccard(a.tags, b.tags);
        tagNeighbourPairs++;
      }
      if (a.lab && b.lab) {
        labNeighbour += deltaE(a.lab, b.lab);
        labNeighbourPairs++;
      }
    }
  }
  for (const i of folderIdx) {
    for (const j of folderIdx) {
      if (i === j) continue;
      folderChancePairs++;
      if (shares(list[i].folders, list[j].folders)) folderChanceSame++;
    }
  }
  const tagged = list.filter((s) => s.tags.size);
  const coloured = list.filter((s) => s.lab);
  let tagRandom = 0;
  let labRandom = 0;
  const samples = 20_000;
  for (let s = 0; s < samples; s++) {
    const a = tagged[Math.floor(rng() * tagged.length)];
    const b = tagged[Math.floor(rng() * tagged.length)];
    if (a && b) tagRandom += jaccard(a.tags, b.tags);
    const c = coloured[Math.floor(rng() * coloured.length)];
    const d = coloured[Math.floor(rng() * coloured.length)];
    if (c && d) labRandom += deltaE(c.lab, d.lab);
  }
  return {
    source: ratio(sameSource / (n * K), sourceChance / n),
    folder: {
      saves: folderIdx.length,
      neighbourPairs: folderPairs,
      ...ratio(
        folderPairs ? folderSame / folderPairs : 0,
        folderChancePairs ? folderChanceSame / folderChancePairs : 0,
      ),
    },
    suggestedTags: {
      saves: tagged.length,
      ...ratio(tagNeighbour / (tagNeighbourPairs || 1), tagRandom / samples),
    },
    colourDeltaE: {
      saves: coloured.length,
      ...ratio(labNeighbour / (labNeighbourPairs || 1), labRandom / samples),
    },
  };
}

function clusterScores(list, pos, key) {
  const n = list.length;
  const k = Math.max(8, Math.round(n / 70));
  const assign = kmeans(pos, n, k, mulberry32(seed + 3));
  const groups = Array.from({ length: k }, () => []);
  for (let i = 0; i < n; i++) groups[assign[i]].push(i);
  const sourceShare = new Map();
  for (const s of list)
    sourceShare.set(s.source, (sourceShare.get(s.source) ?? 0) + 1 / n);
  let dominated = 0;
  let mixed = 0;
  let purity = 0;
  const notes = [];
  groups.forEach((members, c) => {
    if (members.length === 0) return;
    const counts = new Map();
    const tagCounts = new Map();
    for (const i of members) {
      counts.set(list[i].source, (counts.get(list[i].source) ?? 0) + 1);
      for (const t of list[i].tags)
        tagCounts.set(t, (tagCounts.get(t) ?? 0) + 1);
    }
    const [topSource, topCount] = [...counts].sort((a, b) => b[1] - a[1])[0];
    const share = topCount / members.length;
    purity += topCount;
    if (share >= 0.8) dominated++;
    if (share < 0.6) mixed++;
    const mix = [...counts]
      .sort((a, b) => b[1] - a[1])
      .map(([s, v]) => `${s} ${Math.round((v / members.length) * 100)}%`)
      .join(", ");
    const tags = [...tagCounts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([t]) => t)
      .join(", ");
    const sample = members
      .filter((_, idx) => idx % Math.ceil(members.length / 8) === 0)
      .slice(0, 8);
    notes.push(
      `## Cluster ${c + 1}: ${members.length} Saves, top Source ${topSource} (${Math.round(share * 100)}%)\n\n` +
        `Sources: ${mix}\n\nSuggested tags: ${tags || "none"}\n\n` +
        sample
          .map(
            (i) =>
              `- [${list[i].source}/${list[i].mediaType}] ${list[i].label || "(no title)"}`,
          )
          .join("\n"),
    );
  });
  writeFileSync(
    path.join(outDir, `clusters-${key}.md`),
    `# Clusters: ${key}\n\n${notes.join("\n\n")}\n`,
  );
  const expectedPurity = Math.max(...sourceShare.values());
  return {
    clusters: k,
    sourceDominated: dominated,
    sourceMixed: mixed,
    meanTopSourceShare: purity / n,
    largestSourceShareOverall: expectedPurity,
  };
}

function kmeans(pos, n, k, rng) {
  const centres = new Float64Array(k * 2);
  const first = Math.floor(rng() * n);
  centres[0] = pos[first * 2];
  centres[1] = pos[first * 2 + 1];
  const dist = new Float64Array(n).fill(Number.POSITIVE_INFINITY);
  for (let c = 1; c < k; c++) {
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const d =
        (pos[i * 2] - centres[(c - 1) * 2]) ** 2 +
        (pos[i * 2 + 1] - centres[(c - 1) * 2 + 1]) ** 2;
      dist[i] = Math.min(dist[i], d);
      sum += dist[i];
    }
    let pick = rng() * sum;
    let chosen = n - 1;
    for (let i = 0; i < n; i++) {
      pick -= dist[i];
      if (pick <= 0) {
        chosen = i;
        break;
      }
    }
    centres[c * 2] = pos[chosen * 2];
    centres[c * 2 + 1] = pos[chosen * 2 + 1];
  }
  const assign = new Int32Array(n);
  for (let iter = 0; iter < 50; iter++) {
    for (let i = 0; i < n; i++) {
      let best = 0;
      let bestD = Number.POSITIVE_INFINITY;
      for (let c = 0; c < k; c++) {
        const d =
          (pos[i * 2] - centres[c * 2]) ** 2 +
          (pos[i * 2 + 1] - centres[c * 2 + 1]) ** 2;
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      assign[i] = best;
    }
    const sums = new Float64Array(k * 3);
    for (let i = 0; i < n; i++) {
      sums[assign[i] * 3] += pos[i * 2];
      sums[assign[i] * 3 + 1] += pos[i * 2 + 1];
      sums[assign[i] * 3 + 2] += 1;
    }
    for (let c = 0; c < k; c++) {
      if (sums[c * 3 + 2] === 0) continue;
      centres[c * 2] = sums[c * 3] / sums[c * 3 + 2];
      centres[c * 2 + 1] = sums[c * 3 + 1] / sums[c * 3 + 2];
    }
  }
  return assign;
}

/**
 * Hide one vector from 20% of the Saves in the fused layout, place each from its k nearest laid-out
 * Saves in the vector it still has, and measure how far it lands from where the full layout put it.
 */
function placementExperiment() {
  const { pos, list, low } = layouts.fused;
  const n = list.length;
  const rng = mulberry32(seed + 11);
  const held = new Uint8Array(n);
  for (let i = 0; i < n; i++) held[i] = rng() < 0.2 ? 1 : 0;
  const anchors = [...Array(n).keys()].filter((i) => !held[i]);
  const queries = [...Array(n).keys()].filter((i) => held[i]);
  let spacing = 0;
  for (let i = 0; i < n; i++)
    spacing += Math.hypot(
      pos[i * 2] - pos[low.indices[i * K] * 2],
      pos[i * 2 + 1] - pos[low.indices[i * K] * 2 + 1],
    );
  spacing /= n;
  const spaces = {
    "both vectors (fused)": (s) =>
      add(centered(s.text, textMean), centered(s.clip, clipMean)),
    "text only": (s) => centered(s.text, textMean),
    "clip only": (s) => centered(s.clip, clipMean),
  };
  const anchorPos = Float32Array.from(
    anchors.flatMap((i) => [pos[i * 2], pos[i * 2 + 1]]),
  );
  const trueNeighbours = (x, y) =>
    nearestAnchors(anchorPos, anchors.length, x, y, K);
  const out = {
    heldOut: queries.length,
    anchors: anchors.length,
    nearestNeighbourSpacingCards: spacing,
  };
  for (const [name, vec] of Object.entries(spaces)) {
    const anchorVecs = matrix(
      anchors.map((i) => list[i]),
      vec,
    );
    const shifts = [];
    let kept = 0;
    for (const q of queries) {
      const v = vec(list[q]);
      const nearest = nearestByCosine(anchorVecs, anchors.length, v, 10);
      let x = 0;
      let y = 0;
      for (const a of nearest) {
        x += anchorPos[a * 2] / nearest.length;
        y += anchorPos[a * 2 + 1] / nearest.length;
      }
      shifts.push(Math.hypot(x - pos[q * 2], y - pos[q * 2 + 1]));
      const want = new Set(trueNeighbours(pos[q * 2], pos[q * 2 + 1]));
      for (const a of nearestAnchors(anchorPos, anchors.length, x, y, K))
        if (want.has(a)) kept++;
    }
    out[name] = summarise(shifts, spacing, kept / (queries.length * K));
  }
  const shifts = [];
  let kept = 0;
  for (const q of queries) {
    const a = Math.floor(rng() * anchors.length);
    shifts.push(
      Math.hypot(
        anchorPos[a * 2] - pos[q * 2],
        anchorPos[a * 2 + 1] - pos[q * 2 + 1],
      ),
    );
    const want = new Set(trueNeighbours(pos[q * 2], pos[q * 2 + 1]));
    for (const b of nearestAnchors(
      anchorPos,
      anchors.length,
      anchorPos[a * 2],
      anchorPos[a * 2 + 1],
      K,
    ))
      if (want.has(b)) kept++;
  }
  out["random spot (no vector)"] = summarise(
    shifts,
    spacing,
    kept / (queries.length * K),
  );
  return out;
}

function summarise(shifts, spacing, neighbourRecall) {
  const sorted = [...shifts].sort((a, b) => a - b);
  const at = (q) => sorted[Math.floor(q * (sorted.length - 1))];
  return {
    medianShiftCards: at(0.5),
    p90ShiftCards: at(0.9),
    medianShiftInSpacings: at(0.5) / spacing,
    neighbourRecall,
  };
}

function nearestByCosine(data, n, v, k) {
  const best = [];
  for (let i = 0; i < n; i++) {
    let dot = 0;
    for (let j = 0; j < v.length; j++) dot += data[i * v.length + j] * v[j];
    if (best.length < k || dot > best.at(-1)[1]) {
      best.push([i, dot]);
      best.sort((a, b) => b[1] - a[1]);
      if (best.length > k) best.pop();
    }
  }
  return best.map(([i]) => i);
}

function nearestAnchors(anchorPos, n, x, y, k) {
  const best = [];
  for (let i = 0; i < n; i++) {
    const d = (anchorPos[i * 2] - x) ** 2 + (anchorPos[i * 2 + 1] - y) ** 2;
    if (best.length < k || d < best.at(-1)[1]) {
      best.push([i, d]);
      best.sort((a, b) => a[1] - b[1]);
      if (best.length > k) best.pop();
    }
  }
  return best.map(([i]) => i);
}

// ---------------------------------------------------------------- maps

function drawMaps(variant, pos) {
  const n = variant.list.length;
  const size = 2400;
  const fit = fitter(pos, n, size);
  const card = Math.max(4, Math.floor(fit.scale));
  const order = [...new Set(saves.map((s) => s.source))]
    .map((s) => [s, saves.filter((x) => x.source === s).length])
    .sort((a, b) => b[1] - a[1])
    .map(([s]) => s);
  const colourOf = (source) => PALETTE[order.indexOf(source)] ?? OTHER;
  const bySource = createCanvas(size, size);
  const byLook = createCanvas(size, size, [24, 24, 27]);
  for (let i = 0; i < n; i++) {
    const [x, y] = fit.at(i);
    fillRect(bySource, x, y, card, card, colourOf(variant.list[i].source));
    const tile = blurhashTile(variant.list[i].blurhash, card);
    if (tile) drawTile(byLook, x, y, tile, card);
    else fillRect(byLook, x, y, card, card, [90, 90, 90]);
  }
  savePng(bySource, path.join(outDir, "maps", `${variant.key}-by-source.png`));
  savePng(byLook, path.join(outDir, "maps", `${variant.key}-by-look.png`));
  // A close-up at reading zoom: 100 × 100 card units around the densest card, 18 px per card.
  const detailCards = 100;
  const px = 18;
  const centre = densest(pos, n);
  const detail = createCanvas(detailCards * px, detailCards * px, [24, 24, 27]);
  for (let i = 0; i < n; i++) {
    const x = (pos[i * 2] - centre[0] + detailCards / 2) * px;
    const y = (pos[i * 2 + 1] - centre[1] + detailCards / 2) * px;
    if (x < -px || y < -px || x > detail.width || y > detail.height) continue;
    const tile = blurhashTile(variant.list[i].blurhash, px - 2);
    if (tile) drawTile(detail, x, y, tile, px - 2);
    else fillRect(detail, x, y, px - 2, px - 2, [90, 90, 90]);
  }
  savePng(detail, path.join(outDir, "maps", `${variant.key}-close-up.png`));
  drawMaps.legend = order
    .slice(0, PALETTE.length)
    .map((s, i) => [s, PALETTE[i]]);
}

function densest(pos, n) {
  const cells = new Map();
  let best = [0, 0];
  let bestCount = 0;
  for (let i = 0; i < n; i++) {
    const key = `${Math.floor(pos[i * 2] / 50)},${Math.floor(pos[i * 2 + 1] / 50)}`;
    const count = (cells.get(key) ?? 0) + 1;
    cells.set(key, count);
    if (count > bestCount) {
      bestCount = count;
      best = [
        (Math.floor(pos[i * 2] / 50) + 0.5) * 50,
        (Math.floor(pos[i * 2 + 1] / 50) + 0.5) * 50,
      ];
    }
  }
  return best;
}

function writeGallery() {
  const legend = drawMaps.legend
    .map(
      ([s, c]) =>
        `<span style="display:inline-flex;gap:6px;align-items:center;margin-right:14px"><i style="width:12px;height:12px;background:rgb(${c})"></i>${s}</span>`,
    )
    .join("");
  const cells = VARIANTS.map(
    (v) =>
      `<section><h2>${v.label} <small>(${v.list.length} Saves, Source lift ${results[v.key].source.lift.toFixed(2)})</small></h2>` +
      `<div class="pair"><img src="maps/${v.key}-by-source.png"><img src="maps/${v.key}-by-look.png"><img src="maps/${v.key}-close-up.png"></div></section>`,
  ).join("");
  writeFileSync(
    path.join(outDir, "index.html"),
    `<!doctype html><meta charset="utf-8"><title>Explore layout spike</title><style>body{font:14px system-ui;margin:24px;background:#fafaf9}.pair{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}img{width:100%}i{display:inline-block}</style><h1>Explore layout spike</h1><p>Left: coloured by Source. Middle: each card's blurhash. Right: a 100 × 100 card close-up of the densest area.</p><p>${legend}<span>other: grey</span></p>${cells}`,
  );
}

function printSummary() {
  const rows = VARIANTS.map((v) => {
    const r = results[v.key];
    return [
      v.key,
      r.saves,
      r.source.lift.toFixed(2),
      r.folder.lift?.toFixed(2) ?? "-",
      r.suggestedTags.lift.toFixed(2),
      r.colourDeltaE.lift.toFixed(2),
      r.neighbourRecall.toFixed(2),
      r.keepsTextNeighbours?.toFixed(2) ?? "-",
      r.keepsClipNeighbours?.toFixed(2) ?? "-",
      `${r.clusters.sourceDominated}/${r.clusters.clusters}`,
    ].join("\t");
  });
  console.log(
    [
      "variant\tsaves\tsourceLift\tfolderLift\ttagLift\tcolourΔE\trecall\ttextNN\tclipNN\tsourceClusters",
      ...rows,
    ].join("\n"),
  );
}

// ---------------------------------------------------------------- helpers

function coverageOf(save) {
  if (save.text && save.clip) return "both";
  return save.text ? "text" : "clip";
}

function ratio(observed, chance) {
  return { observed, chance, lift: chance > 0 ? observed / chance : null };
}

function shares(a, b) {
  for (const x of a) if (b.has(x)) return true;
  return false;
}

function jaccard(a, b) {
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

function norm(v) {
  return Math.sqrt(v.reduce((s, x) => s + x * x, 0));
}

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot / (norm(a) * norm(b));
}

function labF(t) {
  return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
}

function deltaE(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function blurhashLab(hash) {
  const rgb = blurhashAverage(hash);
  if (!rgb) return null;
  const lin = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const x = (0.4124 * lin[0] + 0.3576 * lin[1] + 0.1805 * lin[2]) / 0.95047;
  const y = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  const z = (0.0193 * lin[0] + 0.1192 * lin[1] + 0.9505 * lin[2]) / 1.08883;
  return [
    116 * labF(y) - 16,
    500 * (labF(x) - labF(y)),
    200 * (labF(y) - labF(z)),
  ];
}
