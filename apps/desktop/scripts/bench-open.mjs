/**
 * Measures warm Explore reopen latency on a generated Library: how many frames pass from the navigation to the scene
 * existing and to its first painted frame. `--size=480` picks the Library size, `--json=<file>` keeps the raw numbers.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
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
const size = Number(option("size") ?? "480");
const json = option("json");

if (!existsSync(path.join(here, "../out/main/index.js"))) {
  console.error(
    "bench-open: out/main/index.js is missing. Run `pnpm --filter @pond/desktop build` first.",
  );
  process.exit(1);
}

function run(script, env) {
  return new Promise((resolve, reject) => {
    /** This shell often exports ELECTRON_RUN_AS_NODE, which would strip the child of its app APIs. */
    const clean = { ...process.env, ...env };
    delete clean.ELECTRON_RUN_AS_NODE;
    const child = spawn(electron, [path.join(here, script)], {
      env: clean,
      stdio: ["ignore", "pipe", "pipe"],
    });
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

const sandbox = mkdtempSync(path.join(tmpdir(), "pond-open-"));
const output = path.join(sandbox, "result.json");
const env = {
  POND_SANDBOX: sandbox,
  POND_BENCH_SAVES: String(size),
  POND_BENCH_OUTPUT: output,
};
try {
  console.error(`bench-open: building ${size} Saves`);
  await run("benchmark-library.cjs", { ...env, POND_BENCH_PHASE: "prepare" });
  console.error("bench-open: measuring");
  await run("bench-open.cjs", env);
  const result = JSON.parse(readFileSync(output, "utf8"));
  if (json) {
    const { writeFileSync } = await import("node:fs");
    writeFileSync(json, JSON.stringify(result, null, 2));
  }
  for (const [i, trial] of result.trials.entries()) {
    console.log(
      `trial ${i + 1}: scene at frame ${trial.scene}, first paint at frame ${trial.painted} (${trial.ms} ms of ${trial.frames} frames)`,
    );
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
