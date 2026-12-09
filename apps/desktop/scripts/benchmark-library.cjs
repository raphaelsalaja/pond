/**
 * One Library size of `bench:libraries`, run by Electron in the sandbox the runner passes in POND_SANDBOX.
 * `prepare` imports a few real image Saves, copies their folders until the Library holds POND_BENCH_SAVES,
 * and indexes them. `measure` opens that Library in a fresh process and records memory and CPU for each scenario.
 */
const { app } = require("electron");
const { randomBytes } = require("node:crypto");
const {
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
const nodePath = require("node:path");
const { setTimeout: sleep } = require("node:timers/promises");
const { cpuPercent } = require("./benchmark/report.cjs");
const { footprintTotals, snapshot } = require("./benchmark/metrics.cjs");
const {
  driver,
  keepOffscreen,
  keepPainting,
  openLibrary,
} = require("./harness/driver.cjs");
const { card, select } = require("./harness/steps.cjs");

const phase = process.env.POND_BENCH_PHASE;
const size = Number(process.env.POND_BENCH_SAVES);
const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
/** Real imports give every copy a finished record, thumbnail and blurhash to start from. */
const TEMPLATES = 24;
const SETTLE_MS = Number(process.env.POND_BENCH_SETTLE_MS ?? 20_000);
const WINDOW_MS = Number(process.env.POND_BENCH_WINDOW_MS ?? 15_000);
const PREVIEWS = 12;
const WINDOW_SIZE = { width: 1440, height: 1000 };
const PALETTE = [
  ["#0f766e", "#99f6e4"],
  ["#b45309", "#fde68a"],
  ["#1e1b4b", "#818cf8"],
  ["#be123c", "#fecdd3"],
  ["#3f6212", "#d9f99d"],
  ["#0c4a6e", "#e0f2fe"],
];
const IMAGE_SIZES = [
  [1600, 1000],
  [1000, 1400],
  [1200, 1200],
  [1600, 900],
];

if (!["prepare", "measure"].includes(phase) || !(size > 0) || !sandbox) {
  console.error(
    "benchmark-library: run through `pnpm --filter @pond/desktop bench:libraries`.",
  );
  process.exit(1);
}

keepPainting();
app.on("browser-window-created", (_, win) => keepOffscreen(win));

let step = "launch";
const onStep = (name) => {
  step = name;
};
const deadline = setTimeout(
  () => fail(new Error("timed out")),
  Number(process.env.POND_BENCH_TIMEOUT_MS ?? 1_800_000),
);

function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED ${phase} ${size} at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

async function until(check, ms, what) {
  const started = Date.now();
  while (Date.now() - started < ms) {
    const value = await check();
    if (value) return value;
    await sleep(500);
  }
  throw new Error(`${what} timed out after ${ms} ms`);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** A ULID, so copies sort and look like the Saves Pond makes. */
function ulid(time) {
  let id = "";
  for (let rest = time, i = 0; i < 10; i++, rest = Math.floor(rest / 32)) {
    id = CROCKFORD[rest % 32] + id;
  }
  for (const byte of randomBytes(16)) id += CROCKFORD[byte % 32];
  return id;
}

/** Copies a Save's folder under a new id: the record is rewritten, every other file is a hard link, so 50,000 Saves cost little disk. */
function copySave(items, templateId, id) {
  const from = nodePath.join(items, `${templateId}.info`);
  const to = nodePath.join(items, `${id}.info`);
  mkdirSync(to);
  for (const name of readdirSync(from)) {
    const target = nodePath.join(to, name.replaceAll(templateId, id));
    if (name.endsWith(".json")) {
      writeFileSync(
        target,
        readFileSync(nodePath.join(from, name), "utf8").replaceAll(
          templateId,
          id,
        ),
      );
    } else {
      linkSync(nodePath.join(from, name), target);
    }
  }
}

const savesCount = (ctx) =>
  ctx
    .query("saves.queryCount", { query: null })
    .then((result) => result.count)
    .catch(() => null);

async function prepare(ctx) {
  const templates = Math.min(TEMPLATES, size);
  for (let index = 0; index < templates; index++) {
    await ctx.seed.image({
      title: `Benchmark ${index + 1}`,
      size: IMAGE_SIZES[index % IMAGE_SIZES.length],
      colors: PALETTE[index % PALETTE.length],
    });
  }
  onStep("templates complete");
  await until(
    async () => {
      const rows = await ctx.query("saves.getMany", { ids: ctx.seed.saves });
      return rows.every((save) => save?.status === "complete");
    },
    120_000,
    "template import",
  );
  const { path } = await ctx.query("library.info");
  const items = nodePath.join(path, "items");
  onStep("copy");
  const now = Date.now();
  for (let index = templates; index < size; index++) {
    copySave(
      items,
      ctx.seed.saves[index % templates],
      ulid(now - (size - index) * 60_000),
    );
  }
  onStep("index");
  /** A rescan of thousands of folders outlasts the harness's query timeout, so start it and watch the count. */
  await ctx.eval('void window.pond.query("library.rescan")');
  const indexed = await until(
    async () => {
      const total = await savesCount(ctx);
      return total === size ? total : null;
    },
    /** About 20 Saves a second at worst, so 100,000 get the time they need. */
    Math.max(600_000, size * 50),
    `indexing ${size} Saves`,
  );
  console.log(`BENCHMARK_PREPARED ${indexed} in ${Date.now() - now} ms`);
}

/** Median of three readings of the total, in MB: physical footprint on macOS, working set elsewhere. */
async function memoryMB() {
  const readings = [];
  for (let index = 0; index < 3; index++) {
    if (index > 0) await sleep(1000);
    const { totals, processes } = snapshot();
    const footprint = await footprintTotals(processes, sandbox);
    readings.push(footprint?.total ?? Math.round(totals.total / 102.4) / 10);
  }
  return readings.sort((a, b) => a - b)[1];
}

/** Runs `work` (or waits) for a window, reading CPU across it and memory at its peak. */
async function scenario(work = () => sleep(WINDOW_MS)) {
  const before = app.getAppMetrics();
  const started = Date.now();
  let peak = 0;
  let running = true;
  const watch = (async () => {
    while (running) {
      const { processes } = snapshot();
      const footprint = await footprintTotals(processes, sandbox);
      const total =
        footprint?.total ??
        processes.reduce((sum, entry) => sum + entry.workingSetMB, 0);
      peak = Math.max(peak, total);
      await sleep(1000);
    }
  })();
  await work();
  const cpu = cpuPercent(before, app.getAppMetrics(), Date.now() - started);
  running = false;
  await watch;
  return { cpuPercent: cpu, peakMB: Math.round(peak * 10) / 10 };
}

async function idle() {
  await sleep(SETTLE_MS);
  const cpu = await scenario();
  return { memoryMB: await memoryMB(), cpuPercent: cpu.cpuPercent };
}

/** Wheels down the grid for the window, then back up, the way someone skims a Library. */
async function browse(win) {
  const end = Date.now() + WINDOW_MS;
  const x = Math.round(WINDOW_SIZE.width / 2);
  const y = Math.round(WINDOW_SIZE.height / 2);
  let deltaY = -120;
  let turns = 0;
  while (Date.now() < end) {
    win.webContents.sendInputEvent({
      type: "mouseWheel",
      x,
      y,
      deltaX: 0,
      deltaY,
    });
    await sleep(16);
    turns++;
    if (turns % 200 === 0) deltaY = -deltaY;
  }
}

/** Opens the first cards in the grid one after another and lets each preview load before closing it. */
async function preview(ctx) {
  const ids = await ctx.eval(
    `[...document.querySelectorAll("[data-library-card][data-save-id]")].slice(0, ${PREVIEWS}).map((el) => el.dataset.saveId)`,
  );
  if (ids.length === 0) throw new Error("The grid shows no cards to preview");
  for (const id of ids) {
    await select(ctx, id);
    await ctx.key("Enter");
    await ctx.waitFor("[data-save-details]");
    await sleep(800);
    await ctx.key("Escape");
    await ctx.waitFor(card(id));
  }
}

async function measure(ctx, win) {
  const total = await savesCount(ctx);
  if (total !== size)
    throw new Error(`Library holds ${total} of ${size} Saves`);
  const scenarios = {};
  onStep("idle, window open");
  scenarios["window-open"] = await idle();
  onStep("browsing");
  await ctx.navigate("/");
  const browsing = await scenario(() => browse(win));
  scenarios.browsing = {
    memoryMB: browsing.peakMB,
    cpuPercent: browsing.cpuPercent,
  };
  onStep("previews");
  await ctx.navigate("/");
  const previews = await scenario(() => preview(ctx));
  scenarios.previews = {
    memoryMB: previews.peakMB,
    cpuPercent: previews.cpuPercent,
  };
  onStep("idle, window closed");
  /** Windows and Linux quit on last close unless a tray keeps Pond resident, which this scenario models. */
  if (process.platform !== "darwin") {
    app.removeAllListeners("window-all-closed");
    app.on("window-all-closed", () => {});
  }
  await new Promise((resolve) => {
    win.once("closed", resolve);
    win.close();
  });
  scenarios["window-closed"] = await idle();
  return scenarios;
}

async function main() {
  const win = await openLibrary(sandbox, { size: WINDOW_SIZE, onStep });
  const ctx = driver(win, { sandbox, onStep });
  if (phase === "prepare") {
    await prepare(ctx);
    clearTimeout(deadline);
    app.exit(0);
    return;
  }
  const scenarios = await measure(ctx, win);
  clearTimeout(deadline);
  const run = {
    saves: size,
    platform: process.platform,
    arch: process.arch,
    electron: process.versions.electron,
    memory: process.platform === "darwin" ? "footprint" : "working set",
    scenarios,
  };
  if (output) writeFileSync(output, JSON.stringify(run, null, 2));
  console.log(`BENCHMARK_MEASURED ${JSON.stringify(run)}`);
  app.exit(0);
}

import("../out/main/index.js").catch(fail);
main().catch(fail);
