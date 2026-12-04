import { spawnSync } from "node:child_process";
import type { SpawnSyncReturns } from "node:child_process";
import { EventEmitter } from "node:events";
import { beforeAll, describe, expect, it } from "vitest";
import { openMcpStdin, watchMcpHost } from "./mcp-host";
import type { McpHostLoss } from "./mcp-host";

function harness(initialParent = 42) {
  const stdin = new EventEmitter();
  let parent = initialParent;
  let tick: (() => void) | null = null;
  let cancelled = false;
  const lost: Array<McpHostLoss> = [];
  const stop = watchMcpHost({
    stdin,
    parentPid: () => parent,
    onLost: (reason) => lost.push(reason),
    every: (run) => {
      tick = run;
      return () => {
        cancelled = true;
      };
    },
  });
  return {
    stdin,
    lost,
    stop,
    reparent: (pid: number) => {
      parent = pid;
    },
    poll: () => tick?.(),
    cancelled: () => cancelled,
  };
}

describe("openMcpStdin", () => {
  let windows: SpawnSyncReturns<string>;

  /** Electron replaces `process.stdin` the same way. */
  beforeAll(() => {
    const script = `
      import { Readable } from "node:stream";
      import { openMcpStdin } from ${JSON.stringify(new URL("mcp-host.ts", import.meta.url).href)};
      const ended = new Readable();
      ended.push(null);
      Object.defineProperty(process, "stdin", { get: () => ended });
      openMcpStdin("win32").pipe(process.stdout);
    `;
    windows = spawnSync(
      process.execPath,
      ["--input-type=module", "-e", script],
      { input: "ping", encoding: "utf8" },
    );
  });

  it("reads the host's pipe on Windows when process.stdin has already ended", () => {
    expect(windows.stdout, windows.stderr).toBe("ping");
  });

  it("keeps process.stdin on macOS and Linux", () => {
    expect(openMcpStdin("darwin")).toBe(process.stdin);
    expect(openMcpStdin("linux")).toBe(process.stdin);
  });
});

describe("watchMcpHost", () => {
  it("reports the host lost when stdin ends", () => {
    const h = harness();
    h.stdin.emit("end");
    expect(h.lost).toEqual(["stdin-closed"]);
    expect(h.cancelled()).toBe(true);
  });

  it("reports the host lost once when stdin ends and closes", () => {
    const h = harness();
    h.stdin.emit("end");
    h.stdin.emit("close");
    expect(h.lost).toEqual(["stdin-closed"]);
    expect(h.stdin.listenerCount("end")).toBe(0);
    expect(h.stdin.listenerCount("close")).toBe(0);
  });

  it("reports the host lost when the process is reparented", () => {
    const h = harness();
    h.poll();
    expect(h.lost).toEqual([]);
    h.reparent(1);
    h.poll();
    expect(h.lost).toEqual(["parent-exited"]);
  });

  it("stops watching without reporting a loss", () => {
    const h = harness();
    h.stop();
    h.stdin.emit("end");
    h.reparent(1);
    h.poll();
    expect(h.lost).toEqual([]);
    expect(h.cancelled()).toBe(true);
  });
});
