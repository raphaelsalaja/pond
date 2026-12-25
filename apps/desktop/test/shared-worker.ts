import { globSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * What a test file mentions when it reads or changes state that outlives it: the database,
 * preferences, the environment, mocks, timers, globals or sharp's process-wide limits.
 */
const LASTING_STATE =
  /\bvi\.|process\.env|globalThis|\bbeforeAll\b|database|[Pp]refs|[Ss]harp|from "electron/;

/**
 * Test files that need a worker of their own. Starting one costs far more than running most
 * files, so every other Node test shares workers.
 */
export function isolatedTests(
  include: string,
  exclude: Array<string>,
): Array<string> {
  const cwd = fileURLToPath(new URL("..", import.meta.url));
  return globSync(include, { cwd, exclude })
    .filter((file) =>
      LASTING_STATE.test(readFileSync(`${cwd}/${file}`, "utf8")),
    )
    .map((file) => file.replaceAll("\\", "/"));
}
