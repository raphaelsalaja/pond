/**
 * Compares Pond's Electron grid with the GPUI prototype on the same Library: memory, CPU and scroll frames.
 * Builds a benchmark Library first when the sandbox has none, builds the Rust binary, then runs each app
 * through the same idle window and timed scroll passes. macOS only (`footprint`, `screencapture`).
 *
 * Options: `--saves=10000`, `--sandbox=<dir>` (defaults under `.artifacts/`), `--rounds=2`,
 * `--passes=2000x5,2000x5,8000x5,8000x5` (px per second × seconds down, then back up),
 * `--shots=<dir>` to keep a screenshot of each window, `--json=<file>` for the raw numbers.
 */
import { execFile, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";

const require = createRequire(import.meta.url);
const electron = require("electron");

const here = import.meta.dirname;
const desktop = path.resolve(here, "../../..");
const repo = path.resolve(desktop, "../..");
const option = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const saves = Number(option("saves") ?? 10_000);
const sandbox = path.resolve(
  option("sandbox") ??
    path.join(repo, `.artifacts/spikes/gpui-grid/library-${saves}`),
);
const rounds = Number(option("rounds") ?? 2);
const passes = (option("passes") ?? "2000x5,2000x5,8000x5,8000x5")
  .split(",")
  .map((pass) => pass.split("x").map(Number));
const shots = option("shots") && path.resolve(option("shots"));
const json = option("json");
const SETTLE_MS = 20_000;
const IDLE_MS = 15_000;
const BOUNDS = { x: 180, y: 80, width: 1440, height: 1000 };

if (process.platform !== "darwin") {
  console.error("gpui-grid spike: macOS only");
  process.exit(1);
}
if (!existsSync(path.join(desktop, "out/main/index.js"))) {
  console.error(
    "gpui-grid spike: out/main/index.js is missing. Run `pnpm --filter @pond/desktop build` first.",
  );
  process.exit(1);
}

function libraryPaths() {
  const appData = path.join(sandbox, "app-data");
  const indexes = path.join(appData, "indexes");
  const index = existsSync(indexes)
    ? readdirSync(indexes).find((name) => name.endsWith(".db"))
    : undefined;
  if (!index) return null;
  const id = index.slice(0, -3);
  return {
    index: path.join(indexes, index),
    thumbs: path.join(appData, "pond-cache/thumbs", id),
    items: path.join(sandbox, "home/Pond/My Pond.pond/items"),
  };
}

/** Lines from a child, handed to `onLine`, with the whole log kept for a failure. */
function lines(child, onLine) {
  const log = [];
  let rest = "";
  const read = (chunk) => {
    log.push(chunk);
    const text = rest + chunk.toString("utf8");
    const parts = text.split("\n");
    rest = parts.pop();
    for (const line of parts) onLine(line);
  };
  child.stdout.on("data", read);
  child.stderr.on("data", (chunk) => log.push(chunk));
  return () => Buffer.concat(log).toString("utf8").slice(-20_000);
}

function prepare() {
  mkdirSync(sandbox, { recursive: true });
  console.error(
    `gpui-grid spike: building ${saves.toLocaleString("en-US")} Saves in ${sandbox}`,
  );
  return new Promise((resolve, reject) => {
    const child = spawn(
      electron,
      [path.join(desktop, "scripts/benchmark-library.cjs")],
      {
        env: {
          ...process.env,
          POND_SANDBOX: sandbox,
          POND_BENCH_PHASE: "prepare",
          POND_BENCH_SAVES: String(saves),
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const log = lines(child, () => {});
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      process.stderr.write(log());
      reject(new Error(`preparing the Library exited with ${code}`));
    });
  });
}

function build() {
  console.error("gpui-grid spike: cargo build --release");
  return promisify(execFile)("cargo", ["build", "--release"], {
    cwd: here,
    maxBuffer: 64 * 1024 * 1024,
  });
}

function runElectron(shot) {
  const env = {
    ...process.env,
    POND_SANDBOX: sandbox,
    SPIKE_SETTLE_MS: String(SETTLE_MS),
    SPIKE_IDLE_MS: String(IDLE_MS),
    SPIKE_PASSES: JSON.stringify(passes),
    SPIKE_BOUNDS: JSON.stringify(BOUNDS),
  };
  if (shot) env.SPIKE_SHOT = shot;
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(here, "main.cjs")], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    let result;
    const log = lines(child, (line) => {
      if (line.startsWith("RESULT ")) result = JSON.parse(line.slice(7));
    });
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0 && result) return resolve(result);
      process.stderr.write(log());
      reject(new Error(`Electron exited with ${code}`));
    });
  });
}

/** Physical footprint of one process in MB, as Activity Monitor shows it. */
async function footprintMB(pid) {
  const scratch = mkdtempSync(path.join(tmpdir(), "pond-gpui-footprint-"));
  const file = path.join(scratch, "footprint.json");
  try {
    await promisify(execFile)(
      "/usr/bin/footprint",
      ["-j", file, "--noCategories", "-p", String(pid)],
      { timeout: 30_000 },
    );
    const report = JSON.parse(readFileSync(file, "utf8"));
    return Math.round((report.processes[0].footprint / 1_048_576) * 10) / 10;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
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

async function runGpui(paths, shot) {
  const binary = path.join(here, "target/release/gpui-grid");
  const child = spawn(
    binary,
    [
      `--index=${paths.index}`,
      `--items=${paths.items}`,
      `--thumbs=${paths.thumbs}`,
      "--bench",
      "--overlay",
      `--x=${BOUNDS.x}`,
      `--y=${BOUNDS.y}`,
    ],
    { stdio: ["pipe", "pipe", "pipe"] },
  );
  const waiting = [];
  const log = lines(child, (line) => {
    const space = line.indexOf(" ");
    const tag = space < 0 ? line : line.slice(0, space);
    const index = waiting.findIndex((entry) => entry.tag === tag);
    if (index < 0) return;
    const [entry] = waiting.splice(index, 1);
    entry.resolve(line.slice(space + 1));
  });
  const exited = new Promise((resolve) => {
    child.on("exit", resolve);
  });
  const next = (tag, ms = 120_000) =>
    Promise.race([
      new Promise((resolve) => {
        waiting.push({ tag, resolve });
      }),
      exited.then((code) => {
        throw new Error(`gpui-grid exited with ${code}\n${log()}`);
      }),
      sleep(ms).then(() => {
        throw new Error(
          `gpui-grid: no ${tag} after ${ms} ms. GPUI draws nothing while its window is hidden, so check the display is awake and unlocked.\n${log()}`,
        );
      }),
    ]);
  const send = (line) => child.stdin.write(`${line}\n`);
  const cpu = async () => {
    const reply = next("CPU");
    send("cpu");
    return Number(await reply);
  };
  const memory = async () => {
    const readings = [];
    for (let index = 0; index < 3; index++) {
      if (index > 0) await sleep(1000);
      readings.push(await footprintMB(child.pid));
    }
    return readings.sort((a, b) => a - b)[1];
  };
  const sampled = async (work) => {
    const before = await cpu();
    const started = Date.now();
    let peak = 0;
    let running = true;
    const watch = (async () => {
      while (running) {
        peak = Math.max(peak, await footprintMB(child.pid));
        await sleep(1000);
      }
    })();
    const result = await work();
    const cpuPercent =
      Math.round((((await cpu()) - before) / (Date.now() - started)) * 1000) /
      10;
    running = false;
    await watch;
    return { ...result, cpuPercent, peak: { total: peak } };
  };
  try {
    const loaded = JSON.parse(await next("LOADED"));
    const ready = JSON.parse(await next("READY"));
    await sleep(SETTLE_MS);
    if (shot) {
      await screenshot(ready.window, shot);
    }
    const idle = await sampled(() => sleep(IDLE_MS));
    const idleMemory = await memory();
    const results = [];
    for (const [speed, seconds] of passes) {
      results.push({
        speed,
        seconds,
        ...(await sampled(async () => {
          const reply = next("SCROLLED", (seconds * 2 + 30) * 1000);
          send(`scroll ${speed} ${seconds}`);
          return JSON.parse(await reply);
        })),
      });
    }
    await sleep(10_000);
    const after = await memory();
    return {
      app: "gpui",
      loadMs: loaded.ms,
      firstScreenMs: ready.firstScreenMs,
      visible: ready.visible,
      idle: { cpuPercent: idle.cpuPercent, memory: { total: idleMemory } },
      passes: results,
      after: { total: after },
    };
  } finally {
    send("quit");
    await Promise.race([exited, sleep(5000)]);
    child.kill();
  }
}

const percentile = (sorted, p) =>
  sorted[Math.min(sorted.length - 1, Math.floor((sorted.length * p) / 100))];

/** Frame interval percentiles, and missed vsyncs (an interval of n vsyncs drops n − 1) as a share of all vsyncs. */
function frameStats(frames, hz) {
  const vsync = 1000 / hz;
  const sorted = [...frames].sort((a, b) => a - b);
  let vsyncs = 0;
  let dropped = 0;
  for (const interval of frames) {
    const n = Math.max(1, Math.round(interval / vsync));
    vsyncs += n;
    dropped += n - 1;
  }
  return {
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    p99: percentile(sorted, 99),
    max: sorted.at(-1),
    dropped: vsyncs ? dropped / vsyncs : 0,
  };
}

const ms = (value) => value.toFixed(1);
const mb = (value) => (value === undefined ? "–" : Math.round(value));

function table(runs) {
  const rows = [
    "| App | Round | Pass | Frame p50 (ms) | p95 | p99 | Max | Dropped | Blank at turn | CPU | Peak MB | Renderer + GPU peak MB |",
    "| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const run of runs) {
    rows.push(
      `| ${run.app} | ${run.round} | idle | | | | | | | ${run.idle.cpuPercent}% | ${mb(run.idle.memory.total)} | ${mb(run.idle.memory.renderer === undefined ? undefined : run.idle.memory.renderer + run.idle.memory.gpu)} |`,
    );
    for (const [index, pass] of run.passes.entries()) {
      const stats = frameStats(pass.frames, run.hz);
      const panes =
        pass.peak.renderer === undefined
          ? undefined
          : pass.peak.renderer + pass.peak.gpu;
      rows.push(
        `| ${run.app} | ${run.round} | ${index + 1}: ${pass.speed} px/s | ${ms(stats.p50)} | ${ms(stats.p95)} | ${ms(stats.p99)} | ${ms(stats.max)} | ${(stats.dropped * 100).toFixed(1)}% | ${pass.turnBlank}/${pass.turnVisible} | ${pass.cpuPercent}% | ${mb(pass.peak.total)} | ${mb(panes)} |`,
      );
    }
    rows.push(
      `| ${run.app} | ${run.round} | after, idle | | | | | | | | ${mb(run.after.total)} | ${mb(run.after.renderer === undefined ? undefined : run.after.renderer + run.after.gpu)} |`,
    );
  }
  return rows.join("\n");
}

if (!libraryPaths()) await prepare();
const paths = libraryPaths();
await build();
if (shots) mkdirSync(shots, { recursive: true });
const runs = [];
for (let round = 1; round <= rounds; round++) {
  const load = (await promisify(execFile)("sysctl", ["-n", "vm.loadavg"]))
    .stdout;
  console.error(`gpui-grid spike: round ${round}, load ${load.trim()}`);
  /** Electron first: it writes the card thumbnails both apps then read from Pond's cache. */
  const shotFor = (app) =>
    shots && round === 1 ? path.join(shots, `${app}.png`) : undefined;
  const electronRun = await runElectron(shotFor("electron"));
  runs.push({ ...electronRun, round, load: load.trim() });
  const gpuiRun = await runGpui(paths, shotFor("gpui"));
  runs.push({ ...gpuiRun, hz: electronRun.hz, round, load: load.trim() });
}
console.log(table(runs));
if (json)
  writeFileSync(json, JSON.stringify({ saves, sandbox, runs }, null, 2));
