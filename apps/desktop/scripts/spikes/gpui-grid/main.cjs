/**
 * Electron half of the GPUI grid spike, launched by `run.mjs` with POND_SANDBOX set to a benchmark Library.
 * Boots the built app, switches the Library to the uniform grid at the default zoom, and runs the same
 * idle window and scroll passes `run.mjs` drives in the GPUI binary. Prints `RESULT {json}`.
 */
const { app, screen } = require("electron");
const { execFile } = require("node:child_process");
const { promisify } = require("node:util");
const { setTimeout: sleep } = require("node:timers/promises");
const { footprintTotals, snapshot } = require("../../benchmark/metrics.cjs");
const { cpuPercent } = require("../../benchmark/report.cjs");
const {
  evalIn,
  keepPainting,
  openLibrary,
} = require("../../harness/driver.cjs");

const sandbox = process.env.POND_SANDBOX;
const settleMs = Number(process.env.SPIKE_SETTLE_MS ?? 20_000);
const idleMs = Number(process.env.SPIKE_IDLE_MS ?? 15_000);
/** `[[px per second, seconds], …]`: each pass scrolls down for that long, then back up. */
const passes = JSON.parse(process.env.SPIKE_PASSES ?? "[[2000,5],[2000,5]]");
const bounds = JSON.parse(
  process.env.SPIKE_BOUNDS ?? '{"x":180,"y":80,"width":1440,"height":1000}',
);
const shot = process.env.SPIKE_SHOT;

if (!sandbox) {
  console.error("gpui-grid spike: run through run.mjs");
  process.exit(1);
}

keepPainting();

function fail(error) {
  console.error("SPIKE_FAILED", error?.stack ?? error);
  app.exit(1);
}

/** Footprint by process type, from the benchmark's own reader. */
async function footprint() {
  const { processes } = snapshot();
  return footprintTotals(processes, sandbox);
}

/** The middle of three readings a second apart, by total. */
async function memory() {
  const readings = [];
  for (let index = 0; index < 3; index++) {
    if (index > 0) await sleep(1000);
    readings.push(await footprint());
  }
  return readings.sort((a, b) => a.total - b.total)[1];
}

/** Runs `work`, reading CPU across it and footprint once a second for the peak. */
async function sampled(work) {
  const before = app.getAppMetrics();
  const started = Date.now();
  let peak = null;
  let running = true;
  const watch = (async () => {
    while (running) {
      const reading = await footprint();
      if (reading && (!peak || reading.total > peak.total)) peak = reading;
      await sleep(1000);
    }
  })();
  const result = await work();
  const cpu = cpuPercent(before, app.getAppMetrics(), Date.now() - started);
  running = false;
  await watch;
  return { ...result, cpuPercent: cpu, peak };
}

/**
 * Scrolls the grid viewport on a fixed timeline, one offset per animation frame, and records every frame interval.
 * At the turn and at the end it counts visible cards whose thumbnail hasn't loaded.
 */
function scrollPass(win, speed, seconds) {
  return evalIn(
    win,
    `new Promise((resolve) => {
      const viewport = document.querySelector("[data-library-grid-viewport]");
      const frames = [];
      let start;
      let last;
      let turn;
      const blankCards = () => {
        const view = viewport.getBoundingClientRect();
        const cards = [...document.querySelectorAll("[data-library-card]")].filter((card) => {
          const box = card.getBoundingClientRect();
          return box.bottom > view.top && box.top < view.bottom;
        });
        const blank = cards.filter((card) => {
          const image = card.querySelector("img");
          return !image || !image.complete || image.naturalWidth === 0;
        }).length;
        return { visible: cards.length, blank };
      };
      const step = (now) => {
        if (start === undefined) start = now;
        if (last !== undefined) frames.push(now - last);
        last = now;
        const t = (now - start) / 1000;
        const down = t < ${seconds} ? t : Math.max(0, ${2 * seconds} - t);
        if (t >= ${seconds} && !turn) turn = blankCards();
        viewport.scrollTo({ top: down * ${speed}, behavior: "instant" });
        if (t < ${2 * seconds}) return requestAnimationFrame(step);
        requestAnimationFrame(() => {
          const end = blankCards();
          resolve({ frames, ...end, turnVisible: turn.visible, turnBlank: turn.blank });
        });
      };
      requestAnimationFrame(step);
    })`,
    (seconds * 2 + 30) * 1000,
  );
}

/** Waits until every card in view shows its thumbnail. */
function thumbnailsShown(win) {
  return evalIn(
    win,
    `new Promise((resolve, reject) => {
      const started = Date.now();
      const poll = () => {
        const viewport = document.querySelector("[data-library-grid-viewport]");
        const view = viewport?.getBoundingClientRect();
        const cards = view ? [...document.querySelectorAll("[data-library-card]")].filter((card) => {
          const box = card.getBoundingClientRect();
          return box.bottom > view.top && box.top < view.bottom;
        }) : [];
        const done = cards.length > 0 && cards.every((card) => card.querySelector("img")?.complete);
        if (done) resolve(cards.length);
        else if (Date.now() - started > 60000) reject(new Error("thumbnails did not load"));
        else setTimeout(poll, 100);
      };
      poll();
    })`,
    70_000,
  );
}

/** Shoots one window by its macOS window number. A screenshot is proof, not a measurement, so a failure only logs. */
async function screenshot(windowNumber, file) {
  try {
    await promisify(execFile)("/usr/sbin/screencapture", [
      "-x",
      "-o",
      `-l${windowNumber}`,
      file,
    ]);
  } catch (error) {
    console.error("screenshot failed", String(error));
  }
}

async function main() {
  const win = await openLibrary(sandbox, {
    size: { width: bounds.width, height: bounds.height },
  });
  /** The Library root's layout and zoom live in localStorage; Pond's default layout is waterfall. */
  await evalIn(
    win,
    `localStorage.setItem("pond.view", "grid"); localStorage.setItem("pond.gridZoom", "130");`,
  );
  win.webContents.reload();
  await sleep(500);
  /** Same window treatment as the GPUI binary's `--overlay`: drawn above a full-screen Space, never focused. */
  win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  win.setAlwaysOnTop(true, "pop-up-menu");
  win.setContentBounds(bounds);
  win.showInactive();
  const visible = await thumbnailsShown(win);
  await sleep(settleMs);
  const hz = screen.getPrimaryDisplay().displayFrequency;
  if (shot) {
    await screenshot(win.getMediaSourceId().split(":")[1], shot);
  }
  const idle = await sampled(() => sleep(idleMs));
  const idleMemory = await memory();
  const results = [];
  for (const [speed, seconds] of passes) {
    results.push({
      speed,
      seconds,
      ...(await sampled(() => scrollPass(win, speed, seconds))),
    });
  }
  await sleep(10_000);
  const after = await memory();
  console.log(
    `RESULT ${JSON.stringify({
      app: "electron",
      electron: process.versions.electron,
      hz,
      visible,
      idle: { cpuPercent: idle.cpuPercent, memory: idleMemory },
      passes: results,
      after,
    })}`,
  );
  app.exit(0);
}

import("../../../out/main/index.js").catch(fail);
main().catch(fail);
