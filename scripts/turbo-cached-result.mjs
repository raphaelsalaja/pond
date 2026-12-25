/**
 * Sets the step output `cached` to `true` when Turborepo already holds a
 * passing result for every cacheable task in the given `turbo run`.
 *
 * Tasks with `cache: false` never have a result. The lint job runs those on
 * every commit, so they don't hold the other jobs back.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

const args = process.argv.slice(2);
const split = args.includes("--") ? args.indexOf("--") : args.length;
/** `pnpm exec` would install the whole workspace first, which is the work a hit avoids. */
const turbo = resolve("node_modules/turbo/bin/turbo");
const run = spawnSync(
  process.execPath,
  [turbo, "run", ...args.slice(0, split), "--dry=json", ...args.slice(split)],
  { encoding: "utf8", maxBuffer: 1 << 28 },
);

let cached = false;
try {
  if (run.status !== 0) throw new Error(run.stderr || `exit ${run.status}`);
  const tasks = JSON.parse(run.stdout).tasks.filter(
    (task) =>
      task.command !== "<NONEXISTENT>" && task.resolvedTaskDefinition.cache,
  );
  const missing = tasks.filter((task) => task.cache.status !== "HIT");
  cached = tasks.length > 0 && missing.length === 0;
  for (const task of tasks) {
    console.log(`${task.cache.status.padEnd(4)} ${task.hash} ${task.taskId}`);
  }
} catch (error) {
  /** Without an answer the job runs its tasks, as it would on a miss. */
  console.log(`::warning::Turborepo cache lookup failed: ${error.message}`);
}

console.log(
  cached ? "Every task passed before with these inputs." : "Not cached.",
);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `cached=${cached}\n`);
}
