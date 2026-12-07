/**
 * Explore renderer spike (#1026): Canvas2D against WebGL at 5,000 and 20,000 synthetic thumbnails, in Electron.
 * `pnpm --filter @pond/desktop spike:explore-renderer` runs every combination and prints one table.
 * `--cards=5000,20000`, `--renderers=canvas2d,webgl`, `--budget=<MB>` (decoded textures, default 256),
 * `--decoders=<n>` concurrent decodes (default 16), `--json=<file>` keeps the raw numbers, `--interactive` opens one window to pan and zoom by hand.
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { loadavg, tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const electron = require("electron");
const here = import.meta.dirname;

const option = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const counts = (option("cards") ?? "5000,20000").split(",").map(Number);
const renderers = (option("renderers") ?? "canvas2d,webgl").split(",");
const budget = Number(option("budget") ?? 256);
const decoders = Number(option("decoders") ?? 16);
const json = option("json");
const interactive = process.argv.includes("--interactive");

if (counts.some((n) => !Number.isInteger(n) || n < 1)) {
  console.error(`spike: --cards takes whole numbers, got ${option("cards")}`);
  process.exit(1);
}
if (renderers.some((name) => !["canvas2d", "webgl"].includes(name))) {
  console.error(`spike: --renderers takes canvas2d and webgl`);
  process.exit(1);
}

function read(command, args) {
  try {
    return execFileSync(command, args, { encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
}

function machine() {
  if (process.platform !== "darwin") return { model: process.platform };
  const displays = read("system_profiler", ["SPDisplaysDataType"]);
  return {
    model: read("sysctl", ["-n", "hw.model"]),
    cpu: read("sysctl", ["-n", "machdep.cpu.brand_string"]),
    memoryGB: Math.round(
      Number(read("sysctl", ["-n", "hw.memsize"])) / 2 ** 30,
    ),
    gpu: displays.match(/Chipset Model: (.+)/)?.[1] ?? "unknown",
    gpuCores: displays.match(/Total Number of Cores: (\d+)/)?.[1] ?? "unknown",
    macOS: read("sw_vers", ["-productVersion"]),
  };
}

function launch(renderer, cards, output) {
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(here, "main.cjs")], {
      env: {
        ...process.env,
        SPIKE_RENDERER: renderer,
        SPIKE_CARDS: String(cards),
        SPIKE_BUDGET_MB: String(budget),
        SPIKE_DECODERS: String(decoders),
        SPIKE_OUTPUT: output ?? "",
        SPIKE_INTERACTIVE: interactive ? "1" : "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    const log = [];
    child.stderr.on("data", (chunk) => {
      log.push(chunk);
      const line = chunk.toString("utf8");
      if (/ p50 /.test(line)) process.stderr.write(line);
    });
    /** A hung run must not leave Electron behind. */
    const timer = interactive
      ? null
      : setTimeout(() => child.kill("SIGKILL"), 10 * 60_000);
    child.on("error", reject);
    child.on("exit", (code) => {
      clearTimeout(timer);
      if (code === 0) return resolve();
      process.stderr.write(Buffer.concat(log).toString("utf8").slice(-8000));
      reject(new Error(`${renderer} ${cards} exited with ${code}`));
    });
  });
}

if (interactive) {
  await launch(renderers.at(-1), counts.at(-1));
  process.exit(0);
}

const host = machine();
const runs = [];
for (const cards of counts) {
  for (const renderer of renderers) {
    const dir = mkdtempSync(path.join(tmpdir(), "pond-explore-spike-run-"));
    const output = path.join(dir, "result.json");
    const loadBefore = loadavg()[0];
    try {
      await launch(renderer, cards, output);
      const run = JSON.parse(readFileSync(output, "utf8"));
      run.load = { before: loadBefore, after: loadavg()[0] };
      runs.push(run);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

const mb = (n) => (n === undefined ? "–" : `${Math.round(n)}`);
const lines = [];
const first = (runs.find((run) => run.info.gpu) ?? runs[0]).info;
lines.push(
  `${host.model} · ${host.cpu} · ${host.gpu} (${host.gpuCores} GPU cores) · ${host.memoryGB} GB · macOS ${host.macOS}`,
  `${first.gpu ?? ""} · ${first.viewport.join("×")} CSS px at ${first.dpr}x · ${first.refreshMs} ms refresh · decoded budget ${budget} MB · ${decoders} decoders · tiers ${first.tiers.join("/")} px`,
  "",
  ...runs.map((run) => {
    const base = run.info.baseline.footprint ?? run.info.baseline.workingSet;
    return `Baseline ${run.info.renderer} ${run.info.cards.toLocaleString("en-US")}: renderer ${mb(base.renderer)} MB, GPU ${mb(base.gpu)} MB, quadtree built in ${run.info.indexMs} ms`;
  }),
  "",
  "| Renderer | Cards | Scenario | Visible | Frame p50 | p95 | p99 | Dropped | Work p95 | Behind at end | Decoded MB | Renderer MB | GPU MB | Load |",
  "| -------- | ----: | -------- | ------: | --------: | --: | --: | ------: | -------: | ------------: | ---------: | ----------: | -----: | ---: |",
);
for (const run of runs) {
  for (const r of run.results) {
    const memory = r.memory.footprint ?? r.memory.workingSet;
    lines.push(
      `| ${run.info.renderer} | ${run.info.cards.toLocaleString("en-US")} | ${r.scenario} | ${r.visibleMax.toLocaleString("en-US")} | ${r.p50} | ${r.p95} | ${r.p99} | ${r.droppedPct}% | ${r.workP95} | ${r.behindAtEndPct}% | ${mb(r.decodedPeakMB)} | ${mb(memory.renderer)} | ${mb(memory.gpu)} | ${run.load.before.toFixed(0)} |`,
    );
  }
}
console.log(lines.join("\n"));
if (json) writeFileSync(json, JSON.stringify({ host, budget, runs }, null, 2));
