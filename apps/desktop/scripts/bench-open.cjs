/**
 * Measures how a warm reopen of Explore reaches the screen: the frames and milliseconds from the navigation to the
 * scene existing and to its first painted frame. Run by `bench-open.mjs` in the sandbox `benchmark-library.cjs` built.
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

const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
const WINDOW_SIZE = { width: 1440, height: 900 };
if (!sandbox || !output) {
  console.error("bench-open: run through bench-open.mjs.");
  process.exit(1);
}

keepPainting();
app.on("browser-window-created", (_, win) => keepOffscreen(win));

let step = "launch";
const onStep = (name) => {
  step = name;
};
const deadline = setTimeout(() => fail(new Error("timed out")), 300_000);
function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED open at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

/** Counts frames in the page until Explore's scene exists and paints, recording the frame each happens on. */
const PROBE = `(() => {
  window.__open = { frames: 0, scene: -1, painted: -1, ms: -1, done: false };
  const began = performance.now();
  (function tick() {
    const m = window.__open;
    m.frames++;
    const scene = window.pondExplore;
    if (m.scene < 0 && scene) m.scene = m.frames;
    if (scene && m.painted < 0 && scene.stats().frames >= 1) {
      m.painted = m.frames;
      m.ms = Math.round((performance.now() - began) * 10) / 10;
    }
    if (m.painted < 0 && m.frames < 600) requestAnimationFrame(tick);
    else m.done = true;
  })();
  return true;
})()`;

async function main() {
  const win = await openLibrary(sandbox, { size: WINDOW_SIZE, onStep });
  const ctx = driver(win, { sandbox, onStep });

  /** Warm the map: open Explore, let it settle, leave. */
  onStep("warm");
  await ctx.navigate("/explore");
  await ctx.waitFor("canvas[data-explore-ready]", 60_000);
  await ctx.waitFor(() =>
    ctx.eval("window.pondExplore?.stats().settled === true"),
  );

  const trials = [];
  for (let trial = 0; trial < 6; trial++) {
    onStep(`trial ${trial + 1}`);
    await ctx.navigate("/");
    await ctx.waitFor(() => ctx.eval("window.pondExplore === undefined"));
    await ctx.wait(120);

    await evalIn(win, PROBE);
    /** Navigate without the helper's own settling wait, so the measurement covers the whole opening. */
    win.webContents.send("pond:nav", "/explore");
    await ctx.waitFor(() => ctx.eval("window.__open?.done === true"), 15_000);
    const read = await ctx.eval(
      "(({ frames, scene, painted, ms }) => ({ frames, scene, painted, ms }))(window.__open)",
    );
    trials.push(read);
  }

  clearTimeout(deadline);
  writeFileSync(output, JSON.stringify({ trials }, null, 2));
  console.log(`BENCHMARK_MEASURED ${JSON.stringify({ trials })}`);
  app.exit(0);
}

import("../out/main/index.js").catch(fail);
main().catch(fail);
