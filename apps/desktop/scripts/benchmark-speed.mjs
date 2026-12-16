/**
 * Times everyday use of a Library of real-looking Saves: launch, scrolling, sorting, searching, opening Saves and moving
 * between pages. 5,000 Saves by default; `--saves=50000` picks another size, `--only=fling,sort` some of the journeys,
 * `--json=<file>` keeps the raw numbers and `--profile=<dir>` keeps CPU profiles of both processes for each journey.
 * `--app=<dir or app.asar>` times another build, so two commits can run by turns on one computer.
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
const saves = Number(option("saves") ?? 5000);
const app = path.resolve(option("app") ?? path.join(here, ".."));
const only = option("only");
const json = option("json");
const profile = option("profile");

if (!Number.isInteger(saves) || saves < 1) {
  console.error(
    `bench:speed: --saves takes a whole number, got ${option("saves")}`,
  );
  process.exit(1);
}
if (
  !app.endsWith(".asar") &&
  !existsSync(path.join(app, "out/main/index.js"))
) {
  console.error(
    `bench:speed: ${path.join(app, "out/main/index.js")} is missing. Run \`pnpm --filter @pond/desktop build\` first.`,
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

const sandbox = mkdtempSync(path.join(tmpdir(), "pond-speed-"));
const output = path.join(sandbox, "result.json");
try {
  const env = { POND_SANDBOX: sandbox, POND_BENCH_OUTPUT: output };
  console.error(`bench:speed: building ${saves.toLocaleString("en-US")} Saves`);
  await run("benchmark-library.cjs", {
    ...env,
    POND_BENCH_SAVES: String(saves),
    POND_BENCH_PHASE: "prepare",
  });
  console.error("bench:speed: measuring");
  await run("benchmark-speed.cjs", {
    ...env,
    POND_BENCH_APP: app,
    ...(only && { POND_BENCH_ONLY: only }),
    ...(profile && { POND_BENCH_PROFILE: path.resolve(profile) }),
  });
  const result = JSON.parse(readFileSync(output, "utf8"));
  if (json) writeFileSync(json, `${JSON.stringify(result, null, 2)}\n`);
  const { launch, journeys } = result;
  console.log(
    `Launch: window ${launch.shown} ms, first card ${launch.card} ms, first picture ${launch.image} ms\n`,
  );
  console.log(
    "| Journey | Typical | Slowest | Long frames | Worst frame | Main process stall |",
  );
  console.log("| --- | --- | --- | --- | --- | --- |");
  for (const [name, journey] of Object.entries(journeys)) {
    if (!journey) continue;
    const time = journey.error
      ? "failed"
      : journey.fps
        ? `${journey.fps} fps`
        : journey.ms
          ? `${journey.ms} ms`
          : "";
    console.log(
      `| ${name} | ${time} | ${journey.worstMs ? `${journey.worstMs} ms` : ""} | ${journey.longFrames} | ${journey.worstFrameMs} ms | ${journey.mainStallMs} ms |`,
    );
  }
} finally {
  rmSync(sandbox, { recursive: true, force: true });
}
