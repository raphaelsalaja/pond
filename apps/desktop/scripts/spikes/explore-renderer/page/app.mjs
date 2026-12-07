/**
 * Explore renderer spike page. Query: `renderer=canvas2d|webgl`, `cards=<n>`, `budget=<MB>`, `interactive`.
 * Scripted runs go through `window.spike.run(name)`, which the Electron main process calls and reads back.
 */
import { createCanvas2D } from "./canvas2d.mjs";
import { CARD_SIDE, makeCards } from "./layout.mjs";
import { buildQuadtree } from "./quadtree.mjs";
import {
  SWATCH_BELOW_CSS_PX,
  TIERS,
  createLoader,
  makePool,
  tierFor,
} from "./thumbnails.mjs";
import { createWebGL } from "./webgl.mjs";

const params = new URLSearchParams(location.search);
const RENDERER = params.get("renderer") ?? "webgl";
const COUNT = Number(params.get("cards") ?? 5000);
const BUDGET_MB = Number(params.get("budget") ?? 256);
const INTERACTIVE = params.has("interactive");
/** Concurrent `createImageBitmap` decodes. */
const DECODERS = Number(params.get("decoders") ?? 16);
const POOL = 384;
const MB = 1024 * 1024;
/** Inertia time constant: a fling travels velocity × τ, close to macOS trackpad momentum. */
const TAU = 0.35;

const canvas = document.querySelector("canvas");
const hud = document.querySelector("output");
const dpr = devicePixelRatio;
let width = innerWidth;
let height = innerHeight;
canvas.width = Math.round(width * dpr);
canvas.height = Math.round(height * dpr);

const setupStarted = performance.now();
const pool = await makePool(POOL);
const poolMs = performance.now() - setupStarted;
const cards = makeCards(
  COUNT,
  pool.map((entry) => entry.aspect),
);
const indexStarted = performance.now();
const tree = buildQuadtree(cards);
const indexMs = performance.now() - indexStarted;
const options = { cards, pool, budgetBytes: BUDGET_MB * 1024 * 1024, dpr };
const renderer =
  RENDERER === "webgl"
    ? createWebGL(canvas, options)
    : createCanvas2D(canvas, options);
const loader = createLoader({
  pool,
  cards,
  renderer,
  maxInFlight: DECODERS,
});
const visible = new Int32Array(COUNT);

const world = cards.bounds;
const fitZoom =
  0.95 *
  Math.min(
    width / (world.maxX - world.minX),
    height / (world.maxY - world.minY),
  );
const camera = {
  x: (world.minX + world.maxX) / 2,
  y: (world.minY + world.maxY) / 2,
  zoom: 0.6,
};
/** Velocity for interactive flings, CSS px per second. */
const velocity = { x: 0, y: 0 };

/** A card near the middle of the world, so scripted paths start inside a neighbourhood rather than in whitespace. */
function cardNear(fx, fy) {
  const tx = world.minX + (world.maxX - world.minX) * fx;
  const ty = world.minY + (world.maxY - world.minY) * fy;
  let best = 0;
  let bestDist = Infinity;
  for (let i = 0; i < COUNT; i++) {
    const d = (cards.x[i] - tx) ** 2 + (cards.y[i] - ty) ** 2;
    if (d < bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return {
    x: cards.x[best] + cards.w[best] / 2,
    y: cards.y[best] + cards.h[best] / 2,
  };
}

const easeOut = (t) => 1 - (1 - t) ** 3;
const fling = (v, t) => v * TAU * (1 - Math.exp(-t / TAU));

/** Flings then a steady drag, as a trackpad would send them, at a fixed zoom. Returns camera offsets in CSS px. */
function panPath(t) {
  const flings = [
    [2400, 0],
    [0, 1800],
    [-2400, -700],
    [1300, 1900],
  ];
  let dx = 0;
  let dy = 0;
  let left = t;
  for (const [vx, vy] of flings) {
    const span = Math.min(left, 1.6);
    dx += fling(vx, span);
    dy += fling(vy, span);
    left -= 1.6;
    if (left <= 0) return [dx, dy];
  }
  return [dx - 1500 * left, dy - 400 * left];
}

const SCENARIOS = {
  /** Mid zoom, cards about 120 CSS px: the everyday browsing case. */
  pan: () => {
    const start = cardNear(0.45, 0.45);
    const zoom = 120 / CARD_SIDE;
    return {
      seconds: 8.4,
      start: { ...start, zoom },
      at: (t) => {
        const [dx, dy] = panPath(t);
        return { x: start.x + dx / zoom, y: start.y + dy / zoom, zoom };
      },
    };
  },
  /** Cards about 24 CSS px: thousands of textured cards on screen, the worst case for per-card draw cost. */
  "pan-dense": () => {
    const start = cardNear(0.5, 0.5);
    const zoom = 24 / CARD_SIDE;
    return {
      seconds: 8.4,
      start: { ...start, zoom },
      at: (t) => {
        const [dx, dy] = panPath(t);
        return { x: start.x + dx / zoom, y: start.y + dy / zoom, zoom };
      },
    };
  },
  /** From one card at 500 CSS px out to the whole Library, then a beat at the overview. */
  "zoom-out": () => {
    const start = cardNear(0.4, 0.55);
    const end = {
      x: (world.minX + world.maxX) / 2,
      y: (world.minY + world.maxY) / 2,
    };
    const from = 500 / CARD_SIDE;
    return {
      seconds: 3,
      start: { ...start, zoom: from },
      at: (t) => {
        const k = easeOut(Math.min(1, t / 2.5));
        return {
          x: start.x + (end.x - start.x) * k,
          y: start.y + (end.y - start.y) * k,
          zoom: Math.exp(
            Math.log(from) + (Math.log(fitZoom) - Math.log(from)) * k,
          ),
        };
      },
    };
  },
  /** From the whole Library into one card at 500 CSS px, then a second while its detail streams in. */
  "zoom-in": () => {
    const start = {
      x: (world.minX + world.maxX) / 2,
      y: (world.minY + world.maxY) / 2,
    };
    const end = cardNear(0.62, 0.38);
    const to = 500 / CARD_SIDE;
    return {
      seconds: 3.5,
      start: { ...start, zoom: fitZoom },
      at: (t) => {
        const k = easeOut(Math.min(1, t / 2.5));
        return {
          x: start.x + (end.x - start.x) * k,
          y: start.y + (end.y - start.y) * k,
          zoom: Math.exp(
            Math.log(fitZoom) + (Math.log(to) - Math.log(fitZoom)) * k,
          ),
        };
      },
    };
  },
};

let frameNumber = 0;
let lastNow = 0;
let script = null;
let recording = null;
let visibleCount = 0;
/** Cards drawn this frame from a lower tier than they want, or as a swatch while their first tier decodes. */
let behind = 0;
let wanting = 0;

function render() {
  const x0 = camera.x - width / 2 / camera.zoom;
  const y0 = camera.y - height / 2 / camera.zoom;
  const x1 = camera.x + width / 2 / camera.zoom;
  const y1 = camera.y + height / 2 / camera.zoom;
  visibleCount = tree.query(x0, y0, x1, y1, visible);
  renderer.begin(frameNumber, width, height);
  const zoom = camera.zoom;
  const cx = width / 2;
  const cy = height / 2;
  behind = 0;
  wanting = 0;
  for (let k = 0; k < visibleCount; k++) {
    const i = visible[k];
    const sx = (cards.x[i] - x0) * zoom;
    const sy = (cards.y[i] - y0) * zoom;
    const sw = cards.w[i] * zoom;
    const sh = cards.h[i] * zoom;
    const longest = sw > sh ? sw : sh;
    const tier = longest < SWATCH_BELOW_CSS_PX ? -1 : tierFor(longest * dpr);
    const exact = renderer.drawCard(i, sx, sy, sw, sh, tier);
    if (tier >= 0) wanting++;
    if (!exact) {
      behind++;
      loader.want(
        i,
        tier,
        Math.abs(sx + sw / 2 - cx) + Math.abs(sy + sh / 2 - cy),
      );
    }
  }
  renderer.end();
  loader.pump();
}

function frame(now) {
  const began = performance.now();
  frameNumber++;
  const dt = lastNow ? (now - lastNow) / 1000 : 0;
  if (script) {
    script.began ??= now;
    const t = (now - script.began) / 1000;
    Object.assign(camera, script.at(Math.min(t, script.seconds)));
    if (t >= script.seconds) {
      const done = script.done;
      script = null;
      done();
    }
  } else if (INTERACTIVE && dt > 0) {
    camera.x -= (velocity.x * dt) / camera.zoom;
    camera.y -= (velocity.y * dt) / camera.zoom;
    const decay = Math.exp(-dt / TAU);
    velocity.x *= decay;
    velocity.y *= decay;
  }
  render();
  const work = performance.now() - began;
  if (recording) {
    if (recording.last !== null) recording.intervals.push(now - recording.last);
    recording.last = now;
    recording.work.push(work);
    recording.visibleMax = Math.max(recording.visibleMax, visibleCount);
    recording.behindAtEnd = wanting === 0 ? 0 : behind / wanting;
    recording.texturedMax = Math.max(
      recording.texturedMax,
      renderer.stats.textured ?? renderer.stats.drawImages,
    );
  }
  if (INTERACTIVE && frameNumber % 15 === 0) {
    hud.textContent = `${RENDERER} · ${COUNT} cards · ${visibleCount} visible · ${(1000 / Math.max(1, now - lastNow)).toFixed(0)} fps · ${(renderer.stats.decodedBytes / MB).toFixed(0)} MB decoded`;
  }
  lastNow = now;
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const nextFrame = () =>
  new Promise((resolve) => {
    requestAnimationFrame(resolve);
  });
const sleep = (ms) =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/** The display's frame interval, from idle frames. */
async function refreshInterval() {
  const stamps = [];
  for (let k = 0; k < 90; k++) stamps.push(await nextFrame());
  const deltas = stamps.slice(1).map((s, k) => s - stamps[k]);
  deltas.sort((a, b) => a - b);
  return deltas[Math.floor(deltas.length / 2)];
}

/** Waits until decodes and uploads for the current view are done, so a scenario starts from a settled screen. */
async function settle(limitMs) {
  const until = performance.now() + limitMs;
  let quiet = 0;
  while (performance.now() < until && quiet < 20) {
    await nextFrame();
    quiet = loader.idle() && renderer.idle() ? quiet + 1 : 0;
  }
}

const percentile = (sorted, p) =>
  sorted.length === 0
    ? 0
    : sorted[
        Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))
      ];
const round = (n) => Math.round(n * 100) / 100;

let interval = 0;

async function run(name) {
  const scenario = SCENARIOS[name]();
  Object.assign(camera, scenario.start);
  await settle(8000);
  await sleep(200);
  const decodesBefore = loader.stats.decodes;
  const uploadBefore = renderer.stats.uploadBytes ?? 0;
  recording = {
    last: null,
    intervals: [],
    work: [],
    visibleMax: 0,
    texturedMax: 0,
    behindAtEnd: 0,
  };
  await new Promise((resolve) => {
    script = { ...scenario, began: null, done: resolve };
  });
  const result = recording;
  recording = null;
  const intervals = result.intervals.toSorted((a, b) => a - b);
  const work = result.work.toSorted((a, b) => a - b);
  /** A frame that took n vsync intervals dropped n − 1 of them. */
  let dropped = 0;
  for (const delta of result.intervals) {
    dropped += Math.max(0, Math.round(delta / interval) - 1);
  }
  return {
    scenario: name,
    frames: result.intervals.length,
    p50: round(percentile(intervals, 50)),
    p95: round(percentile(intervals, 95)),
    p99: round(percentile(intervals, 99)),
    max: round(intervals.at(-1) ?? 0),
    dropped,
    droppedPct: round((100 * dropped) / (result.intervals.length + dropped)),
    workP50: round(percentile(work, 50)),
    workP95: round(percentile(work, 95)),
    workP99: round(percentile(work, 99)),
    visibleMax: result.visibleMax,
    texturedMax: result.texturedMax,
    /** Share of decodable cards still short of their tier on the scenario's last frame: how far decoding lags motion. */
    behindAtEndPct: round(100 * result.behindAtEnd),
    decodes: loader.stats.decodes - decodesBefore,
    uploadMB: round(((renderer.stats.uploadBytes ?? 0) - uploadBefore) / MB),
    decodedMB: round(renderer.stats.decodedBytes / MB),
    decodedPeakMB: round(renderer.stats.decodedBytesPeak / MB),
    atlasPages: renderer.stats.pages,
    evictions: renderer.stats.evictions,
    rejected: renderer.stats.rejected,
    jsHeapMB: round((performance.memory?.usedJSHeapSize ?? 0) / MB),
  };
}

async function ready() {
  interval = await refreshInterval();
  return {
    renderer: RENDERER,
    cards: COUNT,
    clusters: cards.clusters,
    budgetMB: BUDGET_MB,
    decoders: DECODERS,
    tiers: TIERS,
    dpr,
    viewport: [width, height],
    refreshMs: round(interval),
    poolImages: POOL,
    poolMB: round(
      pool.reduce(
        (sum, entry) => sum + entry.medium.size + entry.small.size,
        0,
      ) / MB,
    ),
    poolMs: Math.round(poolMs),
    indexMs: round(indexMs),
    ...renderer.describe(),
  };
}

if (INTERACTIVE) {
  hud.hidden = false;
  addEventListener(
    "wheel",
    (event) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const factor = Math.exp(-event.deltaY * 0.01);
        const wx = camera.x + (event.clientX - width / 2) / camera.zoom;
        const wy = camera.y + (event.clientY - height / 2) / camera.zoom;
        camera.zoom = Math.min(
          8,
          Math.max(fitZoom * 0.5, camera.zoom * factor),
        );
        camera.x = wx - (event.clientX - width / 2) / camera.zoom;
        camera.y = wy - (event.clientY - height / 2) / camera.zoom;
      } else {
        camera.x += event.deltaX / camera.zoom;
        camera.y += event.deltaY / camera.zoom;
      }
    },
    { passive: false },
  );
  let drag = null;
  addEventListener("pointerdown", (event) => {
    drag = { x: event.clientX, y: event.clientY, t: event.timeStamp };
    velocity.x = 0;
    velocity.y = 0;
  });
  addEventListener("pointermove", (event) => {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    const dt = Math.max(1, event.timeStamp - drag.t) / 1000;
    camera.x -= dx / camera.zoom;
    camera.y -= dy / camera.zoom;
    velocity.x = dx / dt;
    velocity.y = dy / dt;
    drag = { x: event.clientX, y: event.clientY, t: event.timeStamp };
  });
  addEventListener("pointerup", () => {
    drag = null;
  });
}

addEventListener("resize", () => {
  width = innerWidth;
  height = innerHeight;
  canvas.width = Math.round(width * dpr);
  canvas.height = Math.round(height * dpr);
});

window.spike = { ready, run, scenarios: Object.keys(SCENARIOS) };
