/**
 * Measures how long Pond makes someone wait, on a Library `benchmark-library.cjs` prepared: launch, scrolling, sorting,
 * searching, opening Saves and moving between pages, with the main-thread stalls and slow queries behind them.
 * Run by `benchmark-speed.mjs`. POND_BENCH_PROFILE names a directory that gets CPU profiles of both processes.
 */
const { app, ipcMain, powerMonitor } = require("electron");
const { mkdirSync, writeFileSync } = require("node:fs");
const { Session } = require("node:inspector/promises");
const nodePath = require("node:path");
const { monitorEventLoopDelay } = require("node:perf_hooks");
const { setTimeout: sleep } = require("node:timers/promises");
const { pathToFileURL } = require("node:url");
const {
  driver,
  evalIn,
  keepOffscreen,
  keepPainting,
} = require("./harness/driver.cjs");
const { select } = require("./harness/steps.cjs");

const sandbox = process.env.POND_SANDBOX;
const output = process.env.POND_BENCH_OUTPUT;
const profiles = process.env.POND_BENCH_PROFILE;
/** The build to measure; a packaged `app.asar` loads its files differently from a loose `out` folder. */
const appRoot = process.env.POND_BENCH_APP ?? nodePath.join(__dirname, "..");
const only = process.env.POND_BENCH_ONLY?.split(",");
const WINDOW_SIZE = { width: 1440, height: 1000 };
const REPEATS = 5;

if (!sandbox || !output) {
  console.error("benchmark-speed: run through benchmark-speed.mjs.");
  process.exit(1);
}

keepPainting();
/** Pond saves its background indexing for when nobody is at the computer; someone is here. */
void app.whenReady().then(() => {
  powerMonitor.getSystemIdleTime = () => 0;
});

const launch = { origin: performance.timeOrigin };
const sinceStart = () => Math.round(performance.now());
let step = "launch";
const onStep = (name) => {
  step = name;
};
const deadline = setTimeout(() => fail(new Error("timed out")), 600_000);
function fail(error) {
  clearTimeout(deadline);
  console.error(`BENCHMARK_FAILED speed at ${step}`);
  console.error(error?.stack ?? error);
  app.exit(1);
}

/** Times every query in the main process, where a slow one holds up all the others. */
let queries = [];
const handle = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) =>
  handle(channel, async (event, ...args) => {
    const started = performance.now();
    try {
      return await listener(event, ...args);
    } finally {
      queries.push({
        name: channel === "pond:query" ? args[0] : channel,
        ms: performance.now() - started,
      });
    }
  });

/** Long frames, and the first time a card and its picture show, recorded in the page from its first script on. */
const PROBE = `(() => {
  const speed = (window.__speed = { card: 0, image: 0, frames: [] });
  const look = () => {
    if (!speed.card && document.querySelector("[data-library-card]")) speed.card = performance.timeOrigin + performance.now();
    const image = document.querySelector("[data-library-card] img");
    if (!speed.image && image?.complete && image.naturalWidth > 0) speed.image = performance.timeOrigin + performance.now();
    if (!speed.image) requestAnimationFrame(look);
  };
  look();
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) speed.frames.push({ at: entry.startTime, ms: entry.duration });
  }).observe({ type: "long-animation-frame", buffered: true });
})()`;

app.on("browser-window-created", (_, win) => {
  keepOffscreen(win);
  if (launch.window) return;
  launch.window = sinceStart();
  if (profiles && !only) profileBoot(win);
  win.webContents.on("dom-ready", () => {
    launch.dom ??= sinceStart();
    void win.webContents.executeJavaScript(PROBE);
  });
  /** macOS sends no `show` while the display sleeps, and Pond shows its window on this event. */
  win.once("ready-to-show", () => {
    launch.shown = sinceStart();
  });
});

const loop = monitorEventLoopDelay({ resolution: 5 });
const median = (values) =>
  [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const round = (value) => Math.round(value * 10) / 10;

async function profiled(win, name, work) {
  if (!profiles || (only && !only.includes(name))) return work();
  const session = new Session();
  session.connect();
  await session.post("Profiler.enable");
  await session.post("Profiler.setSamplingInterval", { interval: 500 });
  await session.post("Profiler.start");
  const page = win?.webContents.debugger;
  if (page) {
    page.attach("1.3");
    await page.sendCommand("Profiler.enable");
    await page.sendCommand("Profiler.setSamplingInterval", { interval: 500 });
    await page.sendCommand("Profiler.start");
  }
  try {
    return await work();
  } finally {
    const save = (where, { profile }) =>
      writeFileSync(
        nodePath.join(profiles, `${name}-${where}.cpuprofile`),
        JSON.stringify(profile),
      );
    save("main", await session.post("Profiler.stop"));
    session.disconnect();
    if (page) {
      save("renderer", await page.sendCommand("Profiler.stop"));
      page.detach();
    }
  }
}

/** Profiles the page from before its first script until it has settled. */
function profileBoot(win) {
  const page = win.webContents.debugger;
  page.attach("1.3");
  void (async () => {
    await page.sendCommand("Profiler.enable");
    await page.sendCommand("Profiler.setSamplingInterval", { interval: 200 });
    await page.sendCommand("Profiler.start");
    await sleep(3000);
    const { profile } = await page.sendCommand("Profiler.stop");
    writeFileSync(
      nodePath.join(profiles, "launch-renderer.cpuprofile"),
      JSON.stringify(profile),
    );
    page.detach();
  })().catch(fail);
}

/** Runs one scenario and reports what it cost beyond its own timings. */
async function scenario(win, name, work) {
  if (only && !only.includes(name)) return undefined;
  onStep(name);
  queries = [];
  loop.reset();
  await evalIn(win, "window.__speed.frames.length = 0");
  let result;
  try {
    result = await profiled(win, name, work);
  } catch (error) {
    result = { error: String(error.message).slice(0, 160) };
    win.webContents.send("pond:nav", "/");
  }
  await sleep(100);
  const frames = await evalIn(win, "window.__speed.frames");
  const byName = new Map();
  for (const { name: query, ms } of queries) {
    const seen = byName.get(query) ?? { count: 0, total: 0, max: 0 };
    seen.count++;
    seen.total += ms;
    seen.max = Math.max(seen.max, ms);
    byName.set(query, seen);
  }
  return {
    ...result,
    longFrames: frames.length,
    worstFrameMs: round(Math.max(0, ...frames.map((frame) => frame.ms))),
    mainStallMs: round(loop.max / 1e6),
    queries: Object.fromEntries(
      [...byName]
        .sort(([, a], [, b]) => b.total - a.total)
        .slice(0, 8)
        .map(([query, seen]) => [
          query,
          {
            count: seen.count,
            total: round(seen.total),
            max: round(seen.max),
          },
        ]),
    ),
  };
}

const clock = () => performance.timeOrigin + performance.now();

/**
 * Milliseconds from sending `act` until `check` holds and that frame has painted. The watcher is in place before the
 * input goes out, and both clocks are wall time, since input events and scripts reach the page by different routes.
 */
async function timed(win, act, check, ms = 20_000) {
  await evalIn(
    win,
    `window.__seen = new Promise((resolve, reject) => {
      const started = performance.now();
      const look = () => {
        if (${check}) requestAnimationFrame(() => resolve(performance.timeOrigin + performance.now()));
        else if (performance.now() - started > ${ms}) reject(new Error(${JSON.stringify(`never saw ${check}`)}));
        else requestAnimationFrame(look);
      };
      requestAnimationFrame(look);
    }); 0`,
  );
  const started = clock();
  await act();
  return (await evalIn(win, "window.__seen", ms + 1000)) - started;
}

/** One Save can lead two sorts, so a new order shows in the first few cards. */
const FIRST = `[...document.querySelectorAll("[data-library-card][data-save-id]")].slice(0, 5).map((el) => el.dataset.saveId).join()`;

async function repeat(times, work) {
  const samples = [];
  for (let index = 0; index < times; index++) samples.push(await work(index));
  return { ms: round(median(samples)), worstMs: round(Math.max(...samples)) };
}

/** Wheels down for six seconds and counts the frames that came late. */
async function scroll(win, deltaY, wheelMs) {
  const counting = evalIn(
    win,
    `new Promise((resolve) => {
      const gaps = [];
      let last = performance.now();
      const started = last;
      const tick = (now) => {
        gaps.push(now - last);
        last = now;
        if (now - started < 6000) requestAnimationFrame(tick);
        else resolve(gaps.slice(1));
      };
      requestAnimationFrame(tick);
    })`,
    20_000,
  );
  const end = Date.now() + 6000;
  while (Date.now() < end) {
    win.webContents.sendInputEvent({
      type: "mouseWheel",
      x: WINDOW_SIZE.width / 2,
      y: WINDOW_SIZE.height / 2,
      deltaX: 0,
      deltaY,
    });
    await sleep(wheelMs);
  }
  const gaps = (await counting).sort((a, b) => a - b);
  /** The scroller, and how far it went: a run that stalls gets less far, so its other figures cover less work. */
  const { top, height } = await evalIn(
    win,
    `(() => {
      let el = document.querySelector("[data-library-card]");
      while (el && !(el.scrollHeight > el.clientHeight && getComputedStyle(el).overflowY !== "visible")) el = el.parentElement;
      return { top: Math.round(el?.scrollTop ?? 0), height: el?.scrollHeight ?? 0 };
    })()`,
  );
  return {
    scrolledPx: top,
    ofPx: height,
    fps: round(1000 / (gaps.reduce((sum, gap) => sum + gap, 0) / gaps.length)),
    p95FrameMs: round(gaps[Math.floor(gaps.length * 0.95)]),
    p99FrameMs: round(gaps[Math.floor(gaps.length * 0.99)]),
    lateFrames: gaps.filter((gap) => gap > 25).length,
  };
}

async function journeys(win) {
  const ctx = driver(win, { sandbox, onStep });
  const results = {};
  const top = async () => {
    await ctx.navigate("/");
    await ctx.waitFor("[data-library-card]");
    await sleep(600);
  };
  await ctx.query("settings.setPrefs", { setup: { version: 999 } });
  /** Downloads change the list while it is being timed. `scrollWhileImporting` covers that case on purpose. */
  await ctx.eval("window.pond.pipelinePause(true)");
  win.webContents.reload();
  await sleep(1500);
  await top();
  results.scroll = await scenario(win, "scroll", () => scroll(win, -120, 16));
  await top();
  results.fling = await scenario(win, "fling", () => scroll(win, -1200, 16));
  await top();

  /** A Library that is still downloading shifts its cards, so each turn picks one that is on screen now. */
  const pick = async (index) => {
    const ids = await ctx.eval(
      `[...document.querySelectorAll("[data-library-card][data-save-id]")].filter((el) => {
        const r = el.getBoundingClientRect();
        return r.top > 80 && r.bottom < innerHeight - 40;
      }).map((el) => el.dataset.saveId)`,
    );
    const id = ids[index % ids.length];
    await select(ctx, id);
    return id;
  };
  const back = async () => {
    await ctx.key("Escape");
    await ctx.waitFor(() =>
      ctx.eval(`!document.querySelector("[data-save-details]")`),
    );
    await sleep(400);
  };
  results.openSave = await scenario(win, "openSave", () =>
    repeat(REPEATS + 1, async (index) => {
      await pick(index);
      const ms = await timed(
        win,
        () => ctx.key("Enter"),
        `document.querySelector("[data-save-details]")`,
      );
      await sleep(400);
      await back();
      return ms;
    }),
  );
  await top();

  results.closeSave = await scenario(win, "closeSave", () =>
    repeat(REPEATS, async (index) => {
      await pick(index);
      await ctx.key("Enter");
      await ctx.waitFor("[data-save-details]");
      await sleep(500);
      const ms = await timed(
        win,
        () => ctx.key("Escape"),
        `!document.querySelector("[data-save-details]")`,
      );
      await sleep(400);
      return ms;
    }),
  );
  await top();

  results.sort = await scenario(win, "sort", async () => {
    const sorts = ["title", "savedAt"];
    return repeat(REPEATS + 1, async (index) => {
      const first = await ctx.eval(FIRST);
      const ms = await timed(
        win,
        () =>
          win.webContents.send(
            "pond:nav",
            `/?sort=${sorts[index % 2]}&dir=${index % 2 ? "desc" : "asc"}`,
          ),
        `${FIRST} && ${FIRST} !== ${JSON.stringify(first)}`,
      );
      await sleep(400);
      return ms;
    });
  });
  await top();

  results.search = await scenario(win, "search", () =>
    repeat(REPEATS, async (index) => {
      await ctx.key("Mod+K");
      await ctx.waitFor('[aria-label="Search Pond"]');
      const word = `benchmark ${index + 7}`;
      const ms = await timed(
        win,
        () => ctx.type(word, { delay: 0 }),
        `[...document.querySelectorAll('[role="option"]')].some((el) => el.textContent.toLowerCase().includes(${JSON.stringify(word)}))`,
      );
      await ctx.key("Escape");
      await ctx.key("Escape");
      await sleep(500);
      return ms;
    }),
  );
  await top();

  for (const [name, path, ready] of [
    ["settings", "/settings", '[role="dialog"]'],
    ["explore", "/explore", "[data-explore-ready]"],
    [
      "trash",
      "/trash",
      "[data-slot='window'] main:not(:has([data-library-card]))",
    ],
  ]) {
    results[name] = await scenario(win, name, () =>
      repeat(REPEATS, async () => {
        await top();
        const ms = await timed(
          win,
          () => win.webContents.send("pond:nav", path),
          `document.querySelector(${JSON.stringify(ready)})`,
        );
        await ctx.key("Escape");
        await sleep(300);
        return ms;
      }),
    );
  }
  await top();
  /** Pond stays in use while Saves arrive, so every refresh an arrival sets off competes with scrolling. */
  results.scrollWhileImporting = await scenario(
    win,
    "scrollWhileImporting",
    async () => {
      let importing = true;
      const imports = (async () => {
        for (let index = 0; importing && index < 40; index++) {
          await ctx.seed.image({
            title: `Arrival ${Date.now()}`,
            size: [800, 600],
            colors: ["#0f766e", "#99f6e4"],
          });
        }
      })();
      const result = await scroll(win, -120, 16);
      importing = false;
      await imports;
      return { ...result, imported: ctx.seed.saves.length };
    },
  );
  await top();
  results.idle = await scenario(win, "idle", async () => {
    await sleep(10_000);
    return {};
  });
  return results;
}

async function main() {
  if (profiles) mkdirSync(profiles, { recursive: true });
  loop.enable();
  const booting = profiled(null, "launch", async () => {
    await import(
      pathToFileURL(nodePath.join(appRoot, "out/main/index.js")).href
    );
    await app.whenReady();
    launch.ready ??= sinceStart();
    while (!launch.shown) await sleep(10);
    await sleep(6000);
  });
  await booting;
  const { BrowserWindow } = require("electron");
  const win = BrowserWindow.getAllWindows().find((w) =>
    w.webContents.getURL().includes("/index.html"),
  );
  if (!win) throw new Error("The Library window did not open");
  const page = await evalIn(win, "window.__speed");
  launch.card = Math.round(page.card - launch.origin);
  launch.image = Math.round(page.image - launch.origin);
  launch.mainStallMs = round(loop.max / 1e6);
  launch.longFrames = page.frames.length;
  launch.worstFrameMs = round(
    Math.max(0, ...page.frames.map((frame) => frame.ms)),
  );
  launch.queries = [...queries]
    .sort((a, b) => b.ms - a.ms)
    .slice(0, 12)
    .map((query) => `${query.name} ${round(query.ms)}`);
  delete launch.origin;
  win.setContentSize(WINDOW_SIZE.width, WINDOW_SIZE.height);
  const run = { launch, journeys: await journeys(win) };
  clearTimeout(deadline);
  writeFileSync(output, JSON.stringify(run, null, 2));
  app.exit(0);
}

main().catch(fail);
