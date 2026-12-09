/**
 * Benchmarks the Explore renderer on generated Libraries of real Saves, 5,000 and 20,000 by default, and prints one table.
 * `--sizes=5000,20000,100000` adds the 100,000 row the PR states; it isn't a default because building that Library takes
 * about 13 minutes on an M4 Max, against two for the defaults.
 * Each size is built by `benchmark-library.cjs` in its own sandbox, then a fresh Electron process opens Explore and drives
 * its camera. `--sizes=5000` picks other sizes, `--json=<file>` keeps the raw numbers, `--shots=<dir>` saves an overview,
 * a dense and a close still, and `--theme=dark` draws them dark.
 */
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);
const electron = require("electron");

const here = import.meta.dirname;
const option = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const sizes = (option("sizes") ?? "5000,20000").split(",").map(Number);
const json = option("json");
const shots = option("shots");
const theme = option("theme") ?? "light";

if (!existsSync(path.join(here, "../out/main/index.js"))) {
  console.error(
    "bench:explore: out/main/index.js is missing. Run `pnpm --filter @pond/desktop build` first.",
  );
  process.exit(1);
}
if (sizes.some((size) => !Number.isInteger(size) || size < 1)) {
  console.error(
    `bench:explore: --sizes takes whole numbers, got ${option("sizes")}`,
  );
  process.exit(1);
}

function run(script, env) {
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(here, script)], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    /** The app logs a lot; keep it for a failure and print only the table otherwise. */
    const log = [];
    child.stdout.on("data", (chunk) => log.push(chunk));
    child.stderr.on("data", (chunk) => log.push(chunk));
    child.on("error", reject);
    child.on("exit", (code) => {
      if (code === 0) return resolve();
      process.stderr.write(Buffer.concat(log).toString("utf8").slice(-20_000));
      reject(new Error(`${script} exited with ${code}`));
    });
  });
}

const runs = [];
for (const saves of sizes) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "pond-explore-"));
  const output = path.join(sandbox, "result.json");
  const env = {
    POND_SANDBOX: sandbox,
    POND_BENCH_SAVES: String(saves),
    POND_BENCH_OUTPUT: output,
  };
  try {
    const started = Date.now();
    console.error(
      `bench:explore: building ${saves.toLocaleString("en-US")} Saves`,
    );
    await run("benchmark-library.cjs", { ...env, POND_BENCH_PHASE: "prepare" });
    console.error(
      `bench:explore: measuring ${saves.toLocaleString("en-US")} Saves (built in ${Math.round((Date.now() - started) / 1000)} s)`,
    );
    const measure = { ...env, POND_BENCH_THEME: theme };
    if (shots) measure.POND_BENCH_SHOTS = path.resolve(shots);
    await run("benchmark-explore.cjs", measure);
    runs.push(JSON.parse(readFileSync(output, "utf8")));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const rows = runs.flatMap((result) =>
  result.scenarios.map((s) => [
    result.saves.toLocaleString("en-US"),
    s.scenario,
    s.visibleMax.toLocaleString("en-US"),
    `${s.p50} / ${s.p95} / ${s.p99}`,
    `${s.droppedPct}%`,
    String(s.workP95),
    `${s.behindAtEndPct}%`,
    String(s.peakTextureMB),
    String(s.rendererMB),
    String(s.gpuMB),
  ]),
);
const header = [
  "Cards",
  "Scenario",
  "Visible",
  "Frame p50 / p95 / p99 (ms)",
  "Dropped",
  "Work p95 (ms)",
  "Behind at end",
  "Texture MB",
  "Renderer MB",
  "GPU MB",
];
const [first] = runs;
console.log(
  `Pond ${require("../package.json").version} · ${first.platform} ${first.arch} · Electron ${first.electron} · WebGL2 ${first.gpu} · ${first.refreshMs} ms per frame`,
);
for (const result of runs) {
  console.log(
    `${result.saves.toLocaleString("en-US")} Saves: ${result.coloured.toLocaleString("en-US")} with a blurhash colour · before scenarios renderer ${result.baseline.rendererMB} MB, GPU ${result.baseline.gpuMB} MB`,
  );
  const l = result.layoutMs;
  console.log(
    `  layout: unembedded ${l.unembedded} ms (${l.unembeddedWaiting.toLocaleString("en-US")} in the ring) · by meaning first ${l.first} ms, cached ${l.cached.join(" / ")} ms · ${l.arrivals.toLocaleString("en-US")} arrivals ${l.withArrivals} ms (${l.moved.toLocaleString("en-US")} cards moved), then ${l.cachedAfterArrivals} ms · ${l.waitingAfterArrivals} still waiting`,
  );
  for (const w of l.worker) {
    console.log(
      `  worker: ${w.full ? "full" : "arrivals"} · placed ${w.placed.toLocaleString("en-US")}, ring ${w.pending.toLocaleString("en-US")} · read ${w.readMs} ms, compute ${w.computeMs} ms, write ${w.writeMs} ms, wall ${w.wallMs} ms`,
    );
  }
}
console.log("");
console.log(`| ${header.join(" | ")} |`);
console.log(`| ${header.map(() => "---").join(" | ")} |`);
for (const row of rows) console.log(`| ${row.join(" | ")} |`);
if (json) writeFileSync(json, `${JSON.stringify(runs, null, 2)}\n`);
