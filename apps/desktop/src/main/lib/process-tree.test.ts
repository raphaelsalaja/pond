import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { EventEmitter, once } from "node:events";
import { beforeAll, describe, expect, it } from "vitest";
import {
  killProcessTree,
  killTrackedProcessTrees,
  ownProcessGroup,
  trackChildProcess,
} from "./process-tree";

function isAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function fakeChild(pid: number | undefined) {
  const signals: Array<NodeJS.Signals | number | undefined> = [];
  const child: Pick<ChildProcess, "pid" | "kill"> = {
    pid,
    kill: (signal) => {
      signals.push(signal);
      return true;
    },
  };
  return { child, signals };
}

describe("killProcessTree", () => {
  it("kills the whole tree with taskkill on windows", () => {
    const { child, signals } = fakeChild(4321);
    const calls: Array<Array<string>> = [];
    killProcessTree(child, "SIGKILL", {
      platform: "win32",
      spawnTaskkill: (args) => calls.push(args),
    });
    expect(calls).toEqual([["/pid", "4321", "/T", "/F"]]);
    expect(signals).toEqual([]);
  });

  it("signals the child's process group on other platforms", () => {
    const { child, signals } = fakeChild(4321);
    const calls: Array<Array<string>> = [];
    const groups: Array<[number, NodeJS.Signals]> = [];
    killProcessTree(child, "SIGTERM", {
      platform: "linux",
      spawnTaskkill: (args) => calls.push(args),
      killGroup: (pgid, signal) => groups.push([pgid, signal]),
    });
    expect(calls).toEqual([]);
    expect(groups).toEqual([[4321, "SIGTERM"]]);
    expect(signals).toEqual([]);
  });

  it("signals the child directly when it has no group of its own", () => {
    const { child, signals } = fakeChild(4321);
    killProcessTree(child, "SIGTERM", {
      platform: "darwin",
      killGroup: () => {
        throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
      },
    });
    expect(signals).toEqual(["SIGTERM"]);
  });

  it("does not throw when taskkill cannot start", () => {
    const { child } = fakeChild(4321);
    expect(() =>
      killProcessTree(child, "SIGKILL", {
        platform: "win32",
        spawnTaskkill: () => {
          throw new Error("spawn failed");
        },
      }),
    ).not.toThrow();
  });
});

describe.skipIf(process.platform === "win32")("process groups", () => {
  /** The grandchild inherits stdout, so the pipe closes only once it has died too. */
  let child: ChildProcess;
  let grandchild = 0;
  beforeAll(async () => {
    child = spawn("sh", ["-c", "sleep 30 & echo $!; wait"], {
      detached: ownProcessGroup(),
      stdio: ["ignore", "pipe", "ignore"],
    });
    const [chunk] = await once(child.stdout ?? new EventEmitter(), "data");
    grandchild = Number(String(chunk).trim());
  });

  it("ends a grandchild of a child spawned in its own group", async () => {
    expect(isAlive(grandchild)).toBe(true);
    const closed = once(child, "close");
    killProcessTree(child, "SIGKILL");
    await closed;
    // A killed grandchild stays a zombie until init reaps it, and a zombie
    // still answers signal 0, so give the reap a moment.
    await expect.poll(() => isAlive(grandchild), { timeout: 2000 }).toBe(false);
  });
});

describe("tracked children", () => {
  class FakeChild extends EventEmitter {
    constructor(readonly pid: number) {
      super();
    }
    kill() {
      return true;
    }
  }
  const trackable = (pid: number) => new FakeChild(pid);

  it("kills the trees of children still running at quit on windows", () => {
    const running = trackable(11);
    const finished = trackable(12);
    trackChildProcess(running, "win32");
    trackChildProcess(finished, "win32");
    finished.emit("close");
    const calls: Array<Array<string>> = [];
    killTrackedProcessTrees({
      platform: "win32",
      spawnTaskkill: (args) => calls.push(args),
    });
    expect(calls).toEqual([["/pid", "11", "/T", "/F"]]);
    killTrackedProcessTrees({
      platform: "win32",
      spawnTaskkill: (args) => calls.push(args),
    });
    expect(calls).toHaveLength(1);
  });

  it("tracks nothing on other platforms", () => {
    trackChildProcess(trackable(21), "linux");
    const calls: Array<Array<string>> = [];
    killTrackedProcessTrees({
      platform: "win32",
      spawnTaskkill: (args) => calls.push(args),
    });
    expect(calls).toEqual([]);
  });
});
