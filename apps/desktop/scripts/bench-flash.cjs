/**
 * Measures whether a warm Explore reopen draws its first frame textured or as placeholder swatches. Run by Electron in
 * the sandbox `benchmark-library.cjs` prepared: opens Explore, lets every thumbnail decode, leaves, then reopens while
 * a probe hooked into the scene's own frame steps records what each of the first frames drew.
 */
const { app } = require("electron");
const { writeFileSync } = require("node:fs");
const {
  driver,
  evalIn,
  keepOffscreen,
  keepPainting,
  openLibrary,
} = require("./harness/driver.cjs");

const size = Number(process.env.POND_BENCH_SAVES);
const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
const WINDOW_SIZE = { width: 1440, height: 900 };

if (!(size > 0) || !sandbox || !output) {
  console.error("bench-flash: run through bench-flash.mjs");
  process.exit(1);
}

keepPainting();
app.on("browser-window-created", (_, win) => keepOffscreen(win));

let step = "launch";
const onStep = (name) => {
  step = name;
  console.error(`bench-flash: ${name}`);
};
const deadline = setTimeout(() => fail(new Error("timed out")), 600_000);

function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED flash ${size} at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

/** Waits until the scene reports itself settled for a few frames in a row, so the bitmap cache is as warm as it gets. */
const SETTLE = `(async () => {
  const scene = window.pondExplore;
  if (!scene) throw new Error("no scene");
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  const until = performance.now() + 60000;
  let quiet = 0;
  while (performance.now() < until && quiet < 12) {
    await frame();
    quiet = scene.stats().settled ? quiet + 1 : 0;
  }
  const stats = scene.stats();
  return { settled: quiet >= 12, decodes: stats.decodes, cacheEntries: stats.bitmapCacheEntries, cards: stats.cards };
})()`;

/**
 * Installed before the warm reopen. Watches for the new scene, then hooks its frame step: at the start of frame N the
 * stats still describe frame N-1, so every render is captured exactly once, whichever way the frame callbacks interleave.
 * A watchdog adds the last frame the step never saw because the scene went idle.
 */
const PROBE = `(() => {
  window.__flash = { frames: [], done: false };
  const beganAt = performance.now();
  const watch = () => {
    const scene = window.pondExplore;
    if (!scene) {
      if (performance.now() - beganAt > 30000) window.__flash = { frames: [], done: true, error: "scene never appeared" };
      else requestAnimationFrame(watch);
      return;
    }
    const recorded = new Map();
    const put = (stats) => {
      if (stats.frames > 0 && !recorded.has(stats.frames)) {
        recorded.set(stats.frames, {
          frame: stats.frames,
          textured: stats.textured,
          swatches: stats.swatches,
          visible: stats.visible,
          behind: stats.behind,
          wanting: stats.wantinging ?? stats.wanting,
          uploadKB: Math.round(stats.uploadBytes / 1024),
        });
      }
    };
    scene.animate(() => {
      const stats = scene.stats();
      put(stats);
      return stats.frames < 30;
    });
    setTimeout(() => {
      put(scene.stats());
      const stats = scene.stats();
      window.__flash = {
        frames: [...recorded.values()].sort((a, b) => a.frame - b.frame),
        finalFrame: stats.frames,
        finalSettled: stats.settled,
        decodes: stats.decodes,
        cacheEntries: stats.bitmapCacheEntries,
        openToSceneMs: Math.round(performance.now() - beganAt),
        done: true,
      };
    }, 4000);
  };
  requestAnimationFrame(watch);
  return true;
})()`;

async function main() {
  const win = await openLibrary(sandbox, { size: WINDOW_SIZE, onStep });
  const ctx = driver(win, { sandbox, onStep });
  onStep("count");
  const total = await ctx
    .query("saves.queryCount", { query: null })
    .then((result) => result.count);
  if (total !== size) throw new Error(`Library holds ${total} of ${size}`);

  onStep("first open");
  await ctx.navigate("/explore");
  await ctx.waitFor("[data-explore-ready]", 60_000);
  const cold = await evalIn(win, SETTLE, 70_000);
  if (!cold.settled) throw new Error("first open never settled");

  onStep("leave");
  await ctx.navigate("/");
  await evalIn(
    win,
    `new Promise((resolve) => {
      const poll = () => (window.pondExplore ? setTimeout(poll, 50) : resolve());
      poll();
    })`,
    20_000,
  );

  onStep("warm reopen");
  await evalIn(win, PROBE);
  await ctx.navigate("/explore");
  await evalIn(
    win,
    `new Promise((resolve, reject) => {
      const started = Date.now();
      const poll = () => {
        if (window.__flash?.done) resolve();
        else if (Date.now() - started > 45000) reject(new Error("probe never finished"));
        else setTimeout(poll, 100);
      };
      poll();
    })`,
    50_000,
  );
  const flash = await evalIn(win, "window.__flash");

  clearTimeout(deadline);
  const run = { saves: size, cold, flash };
  writeFileSync(output, JSON.stringify(run, null, 2));
  console.log(`FLASH_MEASURED ${JSON.stringify(run)}`);
  app.exit(0);
}

import("../out/main/index.js").catch(fail);
main().catch(fail);
