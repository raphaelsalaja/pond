import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { once } from "node:events";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const MODULE = new URL("exit-watchdog.ts", import.meta.url).href;
const KILLED =
  process.platform === "win32" ? [1, null] : ([null, "SIGKILL"] as const);

const running: Array<ChildProcess> = [];

/** Arms the watchdog in a new process, runs `after` there, and resolves with its exit code and signal. */
function runArmed(stallMs: number, after: string): Promise<Array<unknown>> {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { armExitWatchdog } = await import(${JSON.stringify(MODULE)});
       armExitWatchdog({ stallMs: ${stallMs}, onError: (error) => { throw error; } });
       ${after}`,
    ],
    { stdio: ["ignore", "ignore", "inherit"] },
  );
  running.push(child);
  return once(child, "exit");
}

describe("exit watchdog", () => {
  let blocked: Array<unknown> = [];
  let finished: Array<unknown> = [];

  beforeAll(async () => {
    [blocked, finished] = await Promise.all([
      runArmed(
        500,
        "Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);",
      ),
      runArmed(60_000, ""),
    ]);
  });

  afterAll(() => {
    for (const child of running) child.kill("SIGKILL");
  });

  it("ends a process whose main thread is blocked", () => {
    expect(blocked).toEqual(KILLED);
  });

  it("does not hold up or end a process that exits in time", () => {
    expect(finished).toEqual([0, null]);
  });
});
