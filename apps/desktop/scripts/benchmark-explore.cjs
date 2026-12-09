/**
 * One Library size of `bench:explore`, run by Electron in the sandbox `benchmark-library.cjs` prepared. It opens Explore
 * on the whole Library and drives its camera along fixed paths from the renderer spike (#1066), reading frame times from
 * `requestAnimationFrame` and process memory after each path.
 */
const { app, utilityProcess } = require("electron");
const { writeFileSync } = require("node:fs");
const nodePath = require("node:path");
const { footprintTotals, snapshot } = require("./benchmark/metrics.cjs");
const {
  driver,
  evalIn,
  keepOffscreen,
  keepPainting,
  openLibrary,
} = require("./harness/driver.cjs");
const { seedVectors } = require("./harness/vectors.cjs");

const size = Number(process.env.POND_BENCH_SAVES);
const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
const shots = process.env.POND_BENCH_SHOTS;
const theme = process.env.POND_BENCH_THEME ?? "light";
const WINDOW_SIZE = { width: 1440, height: 900 };

if (!(size > 0) || !sandbox || !output) {
  console.error(
    "benchmark-explore: run through `pnpm --filter @pond/desktop bench:explore`.",
  );
  process.exit(1);
}

/** Listens to the Explore layout worker's answers, which carry how long it spent reading, computing and writing. */
const placements = [];
const fork = utilityProcess.fork.bind(utilityProcess);
utilityProcess.fork = (modulePath, ...rest) => {
  const child = fork(modulePath, ...rest);
  if (String(modulePath).includes("explore-layout-worker")) {
    const began = performance.now();
    child.on("message", (message) => {
      if (!message?.ok) return;
      const { full, placed, pending, readMs, computeMs, writeMs } =
        message.result;
      placements.push({
        full,
        placed,
        pending,
        readMs: Math.round(readMs),
        computeMs: Math.round(computeMs),
        writeMs: Math.round(writeMs),
        wallMs: Math.round(performance.now() - began),
      });
    });
  }
  return child;
};

keepPainting();
app.on("browser-window-created", (_, win) => keepOffscreen(win));

let step = "launch";
const onStep = (name) => {
  step = name;
};
const deadline = setTimeout(
  () => fail(new Error("timed out")),
  Number(process.env.POND_BENCH_TIMEOUT_MS ?? 900_000),
);

function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED explore ${size} at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

/**
 * Runs in the page. Camera paths are in world units, where a card's longest side is 200, so they match the spike's.
 * `run(name)` waits for the view to settle, plays the path through `scene.animate` and returns frame and texture numbers.
 */
const PAGE = String.raw`(() => {
  const CARD = 200;
  const scene = window.pondExplore;
  const fit = scene.fit();
  const easeOut = (t) => 1 - (1 - t) ** 3;
  const TAU = 0.35;
  const fling = (v, t) => v * TAU * (1 - Math.exp(-t / TAU));
  const panPath = (t) => {
    const flings = [[2400, 0], [0, 1800], [-2400, -700], [1300, 1900]];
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
  };
  const near = (fx, fy) => {
    const span = 1 / fit.zoom;
    return { x: fit.x + (fx - 0.5) * 1440 * span, y: fit.y + (fy - 0.5) * 900 * span };
  };
  const pan = (cssPx, start) => {
    const zoom = cssPx / CARD;
    return {
      seconds: 8.4,
      start: { ...start, zoom },
      at: (t) => {
        const [dx, dy] = panPath(t);
        return { x: start.x + dx / zoom, y: start.y + dy / zoom, zoom };
      },
    };
  };
  const fly = (from, to, seconds) => ({
    seconds,
    start: from,
    at: (t) => {
      const k = easeOut(Math.min(1, t / 2.5));
      return {
        x: from.x + (to.x - from.x) * k,
        y: from.y + (to.y - from.y) * k,
        zoom: Math.exp(Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * k),
      };
    },
  });
  const scenarios = {
    pan: () => pan(120, near(0.45, 0.45)),
    "pan-dense": () => pan(24, near(0.5, 0.5)),
    /** The widest zoom that still draws pictures: the most cards a frame stages one by one. */
    "pan-wide": () => pan(7, near(0.5, 0.5)),
    "zoom-out": () => fly({ ...near(0.4, 0.55), zoom: 500 / CARD }, fit, 3),
    "zoom-in": () => fly(fit, { ...near(0.62, 0.38), zoom: 500 / CARD }, 3.5),
    /** Every card travels to a shuffled cell and across again while all of them are in view: the most a frame rewrites. */
    shuffle: () => {
      const count = scene.ids.length;
      const order = Array.from({ length: count }, (_, i) => i);
      for (let i = count - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [order[i], order[j]] = [order[j], order[i]];
      }
      /** Every card's box in a random slot of a square grid. */
      const side = Math.ceil(Math.sqrt(count));
      const pitch = 240;
      const left = new Float32Array(count);
      const top = new Float32Array(count);
      for (const [slot, card] of order.entries()) {
        left[card] = ((slot % side) - Math.floor(side / 2)) * pitch;
        top[card] = (Math.floor(slot / side) - Math.floor(side / 2)) * pitch;
      }
      /** The same grid turned half round, so every card crosses it on the way back. */
      const home = {
        left: left.map((x) => -x),
        top: top.map((y) => -y),
      };
      let back = false;
      return {
        seconds: 5,
        start: fit,
        begin: () => scene.arrange({ left, top }, 2.4),
        at: (t) => {
          if (t >= 2.5 && !back) {
            back = true;
            scene.arrange(home, 2.4);
          }
          return fit;
        },
      };
    },
    /** Every other card fades out under a filter and back while the whole map is in view: every fade rewritten each frame. */
    filter: () => {
      const shown = new Uint8Array(scene.ids.length);
      for (let i = 0; i < shown.length; i += 2) shown[i] = 1;
      let back = false;
      return {
        seconds: 3,
        start: fit,
        begin: () => scene.filter(shown, 0.6),
        at: (t) => {
          if (t >= 1.5 && !back) {
            back = true;
            scene.filter(null, 0.6);
          }
          return fit;
        },
      };
    },
  };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  async function settle(limitMs) {
    const until = performance.now() + limitMs;
    let quiet = 0;
    while (performance.now() < until && quiet < 20) {
      await frame();
      quiet = scene.stats().settled ? quiet + 1 : 0;
    }
    return quiet >= 20;
  }
  async function refresh() {
    const stamps = [];
    for (let k = 0; k < 90; k++) stamps.push(await frame());
    const deltas = stamps.slice(1).map((s, k) => s - stamps[k]).sort((a, b) => a - b);
    return deltas[Math.floor(deltas.length / 2)];
  }
  const pct = (sorted, p) => sorted.length === 0 ? 0 : sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))];
  const round = (n) => Math.round(n * 100) / 100;
  async function run(name, interval) {
    const scenario = scenarios[name]();
    scene.setCamera(scenario.start);
    const settled = await settle(20_000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const before = scene.stats();
    const intervals = [];
    const work = [];
    let visibleMax = 0;
    let texturedMax = 0;
    let last = null;
    let began = null;
    let end = before;
    scenario.begin?.();
    await new Promise((resolve) => {
      scene.animate((now) => {
        if (began === null) began = now;
        else {
          intervals.push(now - last);
          const stats = scene.stats();
          work.push(stats.workMs);
          visibleMax = Math.max(visibleMax, stats.visible);
          texturedMax = Math.max(texturedMax, stats.textured);
          end = stats;
        }
        last = now;
        const t = (now - began) / 1000;
        scene.setCamera(scenario.at(Math.min(t, scenario.seconds)));
        if (t >= scenario.seconds) {
          resolve();
          return false;
        }
        return true;
      });
    });
    await frame();
    end = scene.stats();
    const sortedIntervals = intervals.toSorted((a, b) => a - b);
    const sortedWork = work.toSorted((a, b) => a - b);
    let dropped = 0;
    for (const delta of intervals) dropped += Math.max(0, Math.round(delta / interval) - 1);
    return {
      scenario: name,
      settledBefore: settled,
      frames: intervals.length,
      p50: round(pct(sortedIntervals, 50)),
      p95: round(pct(sortedIntervals, 95)),
      p99: round(pct(sortedIntervals, 99)),
      max: round(sortedIntervals.at(-1) ?? 0),
      droppedPct: round((100 * dropped) / (intervals.length + dropped)),
      workP50: round(pct(sortedWork, 50)),
      workP95: round(pct(sortedWork, 95)),
      workP99: round(pct(sortedWork, 99)),
      visibleMax,
      texturedMax,
      behindAtEndPct: end.wanting === 0 ? 0 : round((100 * end.behind) / end.wanting),
      decodes: end.decodes - before.decodes,
      failures: end.failures - before.failures,
      uploadMB: round((end.uploadBytes - before.uploadBytes) / 1048576),
      textureMB: round(end.textureBytes / 1048576),
      peakTextureMB: round(end.peakTextureBytes / 1048576),
      pages: end.pages,
      rejected: end.rejected - before.rejected,
      drawCalls: end.drawCalls,
    };
  }
  return { refresh, run, settle, fit, cards: scene.stats().cards };
})()`;

/** Every hundredth Save waits for its vector until the map exists, so its placement times the arrival path. */
const held = (index) => index % 100 === 37;

/** Times `count` opens of the whole Library's map in the page, and returns them with the last map's version and ring. */
async function measureLayout(win, count) {
  return evalIn(
    win,
    `(async () => {
    const times = [];
    let layout = null;
    for (let k = 0; k < ${count}; k++) {
      const began = performance.now();
      layout = await window.pond.query("explore.layout", {});
      times.push(Math.round(performance.now() - began));
      if (layout.ids.length !== ${size}) throw new Error("layout has " + layout.ids.length + " cards");
    }
    window.__previousLayout = window.__lastLayout;
    window.__lastLayout = layout;
    return { times, version: layout.version, waiting: layout.waiting };
  })()`,
    900_000,
  );
}

async function memory() {
  const { processes } = snapshot();
  const footprint = await footprintTotals(processes, sandbox);
  const pick = (type) =>
    processes
      .filter((entry) => entry.type === type)
      .reduce(
        (sum, entry) => sum + (entry.footprintMB ?? entry.workingSetMB),
        0,
      );
  return {
    rendererMB: Math.round(pick("Tab")),
    gpuMB: Math.round(pick("GPU")),
    totalMB: footprint?.total ?? null,
  };
}

async function shoot(win, name) {
  if (!shots) return;
  const image = await win.webContents.capturePage();
  writeFileSync(
    nodePath.join(shots, `${size}-${name}-${theme}.png`),
    image.toPNG(),
  );
}

async function main() {
  const win = await openLibrary(sandbox, {
    size: WINDOW_SIZE,
    onStep,
    prefs: { preferences: { appearance: theme } },
  });
  const ctx = driver(win, { sandbox, onStep });
  onStep("count");
  const total = await ctx
    .query("saves.queryCount", { query: null })
    .then((result) => result.count);
  if (total !== size) throw new Error(`Library holds ${total} of ${size}`);

  onStep("layout");
  /** With no vectors yet every Save waits in the ring: the map a Library has before indexing finishes. */
  const unembedded = await measureLayout(win, 1);
  onStep("seed vectors");
  const seeded = seedVectors(
    app.getPath("userData"),
    unembedded.version,
    (index) => !held(index),
  );
  onStep("first answer");
  /** What Explore asks first: a stand-in at once, while the worker lays out a scope it has never placed. */
  const quick = await evalIn(
    win,
    `(async () => {
    const began = performance.now();
    const layout = await window.pond.query("explore.layout", { quick: true });
    return { ms: Math.round(performance.now() - began), arranging: layout.arranging };
  })()`,
  );
  if (!quick.arranging) throw new Error("the first answer wasn't a stand-in");
  onStep("layout by meaning");
  /** The first open waits for that run in the worker; the next two read the stored map. */
  const layout = await measureLayout(win, 3);
  onStep("arrivals");
  const arriving = seedVectors(
    app.getPath("userData"),
    unembedded.version,
    () => true,
  );
  /** One open that places the held-back 1% beside their neighbours, then one that reads them back. */
  const arrivals = await measureLayout(win, 2);
  /** Cards that moved between the map before the arrivals and after: only the held-back Saves leaving the ring may. */
  const moved = await evalIn(
    win,
    `(() => {
    const before = window.__previousLayout;
    const after = window.__lastLayout;
    const index = new Map(after.ids.map((id, i) => [id, i]));
    let moved = 0;
    for (const [i, id] of before.ids.entries()) {
      const j = index.get(id);
      if (before.cols[i] !== after.cols[j] || before.rows[i] !== after.rows[j]) moved++;
    }
    return moved;
  })()`,
  );
  if (moved > arriving.seeded) {
    throw new Error(`${moved} cards moved when ${arriving.seeded} arrived`);
  }
  onStep("neighbours");
  /** A focused card's neighbourhood: the first read after arrivals loads every reduced vector, the rest reuse them. */
  const neighbours = await evalIn(
    win,
    `(async () => {
    const ids = window.__lastLayout.ids;
    const pick = (k) => ids[Math.floor((k * 7919) % ids.length)];
    const time = async (saveId) => {
      const began = performance.now();
      const { ids: near } = await window.pond.query("explore.neighbours", { saveId });
      if (near.length === 0) throw new Error("no neighbours for " + saveId);
      return performance.now() - began;
    };
    const cold = await time(pick(1));
    const warm = [];
    for (let k = 2; k < 32; k++) warm.push(await time(pick(k)));
    warm.sort((a, b) => a - b);
    return { cold: Math.round(cold), warmP50: Math.round(warm[15] * 10) / 10, warmP95: Math.round(warm[28] * 10) / 10 };
  })()`,
  );
  onStep("facets");
  /** What Gather by and Filter read: each Save's month, source, author and kind, once per open map. */
  const facets = await evalIn(
    win,
    `(async () => {
    const times = [];
    for (let k = 0; k < 6; k++) {
      const began = performance.now();
      const read = await window.pond.query("explore.facets", {});
      if (read.ids.length === 0) throw new Error("no facets");
      times.push(performance.now() - began);
    }
    const warm = times.slice(1).sort((a, b) => a - b);
    return { first: Math.round(times[0]), warmP50: Math.round(warm[2]) };
  })()`,
  );
  const layoutMs = {
    moved,
    worker: placements,
    unembedded: unembedded.times[0],
    unembeddedWaiting: unembedded.waiting,
    seeded,
    quick: quick.ms,
    first: layout.times[0],
    cached: layout.times.slice(1),
    waitingAfterFirst: layout.waiting,
    arrivals: arriving.seeded,
    withArrivals: arrivals.times[0],
    cachedAfterArrivals: arrivals.times[1],
    waitingAfterArrivals: arrivals.waiting,
    neighbours,
    facets,
  };
  /** Cards with a blurhash colour; the rest wait as the placeholder surface until their picture loads. */
  const coloured = await evalIn(
    win,
    'window.pond.query("explore.layout", {}).then((layout) => layout.colors.filter((color) => color >= 0).length)',
  );
  onStep("open explore");
  await ctx.navigate("/explore");
  await ctx.waitFor("[data-explore-ready]", 60_000);
  await evalIn(win, `window.__bench = ${PAGE}; true`);
  const baseline = await memory();
  const interval = await evalIn(win, "window.__bench.refresh()");
  const gpu = await evalIn(
    win,
    `(() => { const gl = document.createElement("canvas").getContext("webgl2"); const info = gl && gl.getExtension("WEBGL_debug_renderer_info"); return gl ? (info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER)) : "unavailable"; })()`,
  );
  const scenarios = [];
  for (const name of [
    "pan",
    "pan-dense",
    "pan-wide",
    "zoom-out",
    "zoom-in",
    "shuffle",
    "filter",
  ]) {
    onStep(name);
    const result = await evalIn(
      win,
      `window.__bench.run(${JSON.stringify(name)}, ${interval})`,
      120_000,
    );
    scenarios.push({ ...result, ...(await memory()) });
  }
  if (shots) {
    onStep("shots");
    for (const [name, camera] of [
      ["01-overview", "window.__bench.fit"],
      [
        "02-mid",
        "({ x: window.__bench.fit.x, y: window.__bench.fit.y, zoom: 24 / 200 })",
      ],
      [
        "03-close",
        "({ x: window.__bench.fit.x, y: window.__bench.fit.y, zoom: 160 / 200 })",
      ],
    ]) {
      await evalIn(
        win,
        `(async () => { window.pondExplore.setCamera(${camera}); await window.__bench.settle(30000); })()`,
        60_000,
      );
      await shoot(win, name);
    }
  }
  clearTimeout(deadline);
  const run = {
    saves: size,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    gpu,
    refreshMs: Math.round(interval * 100) / 100,
    layoutMs,
    coloured,
    baseline,
    scenarios,
  };
  writeFileSync(output, JSON.stringify(run, null, 2));
  console.log(`BENCHMARK_MEASURED ${JSON.stringify(run)}`);
  app.exit(0);
}

import("../out/main/index.js").catch(fail);
main().catch(fail);
