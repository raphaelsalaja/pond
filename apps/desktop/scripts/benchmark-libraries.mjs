/**
 * Benchmarks memory and CPU on generated Libraries of 100, 5,000 and 50,000 Saves and prints one table.
 * Each size gets its own sandbox: one Electron run builds the Library, a fresh one measures it.
 * `--sizes=100,5000` picks other sizes; `--json=<file>` keeps the raw numbers.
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
const { formatTable } = require("./benchmark/report.cjs");
const electron = require("electron");

const here = import.meta.dirname;
const option = (name) =>
  process.argv
    .find((arg) => arg.startsWith(`--${name}=`))
    ?.slice(name.length + 3);
const sizes = (option("sizes") ?? "100,5000,50000").split(",").map(Number);
const json = option("json");

if (!existsSync(path.join(here, "../out/main/index.js"))) {
  console.error(
    "bench:libraries: out/main/index.js is missing. Run `pnpm --filter @pond/desktop build` first.",
  );
  process.exit(1);
}
if (sizes.some((size) => !Number.isInteger(size) || size < 1)) {
  console.error(
    `bench:libraries: --sizes takes whole numbers, got ${option("sizes")}`,
  );
  process.exit(1);
}

function run(phase, saves, sandbox, output) {
  return new Promise((resolve, reject) => {
    const child = spawn(electron, [path.join(here, "benchmark-library.cjs")], {
      env: {
        ...process.env,
        POND_SANDBOX: sandbox,
        POND_BENCH_PHASE: phase,
        POND_BENCH_SAVES: String(saves),
        POND_BENCH_OUTPUT: output,
      },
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
      reject(new Error(`${phase} ${saves} Saves exited with ${code}`));
    });
  });
}

const runs = [];
for (const saves of sizes) {
  const sandbox = mkdtempSync(path.join(tmpdir(), "pond-bench-"));
  const output = path.join(sandbox, "result.json");
  try {
    const started = Date.now();
    console.error(
      `bench:libraries: building ${saves.toLocaleString("en-US")} Saves`,
    );
    await run("prepare", saves, sandbox, output);
    console.error(
      `bench:libraries: measuring ${saves.toLocaleString("en-US")} Saves (built in ${Math.round((Date.now() - started) / 1000)} s)`,
    );
    await run("measure", saves, sandbox, output);
    runs.push(JSON.parse(readFileSync(output, "utf8")));
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
}

const [first] = runs;
console.log(
  `Pond ${require("../package.json").version} · ${first.platform} ${first.arch} · Electron ${first.electron} · memory is ${first.memory}, CPU is a share of one core`,
);
console.log("");
console.log(formatTable(runs));
if (json) writeFileSync(json, `${JSON.stringify(runs, null, 2)}\n`);
