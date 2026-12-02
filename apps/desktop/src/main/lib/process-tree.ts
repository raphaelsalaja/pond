import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";

type KillableProcess = Pick<ChildProcess, "pid" | "kill">;

type TrackableProcess = KillableProcess & {
  once(event: "close", listener: () => void): void;
};

type ProcessTreeKillDeps = {
  platform?: NodeJS.Platform;
  spawnTaskkill?: (args: Array<string>) => void;
  killGroup?: (pgid: number, signal: NodeJS.Signals) => void;
};

function killGroup(pgid: number, signal: NodeJS.Signals) {
  process.kill(-pgid, signal);
}

/**
 * Spawn option that puts a child in its own process group on macOS and Linux,
 * so `killProcessTree` can signal everything it starts (yt-dlp's ffmpeg).
 */
export function ownProcessGroup(platform: NodeJS.Platform = process.platform) {
  return platform !== "win32";
}

function spawnTaskkill(args: Array<string>) {
  const taskkill = spawn("taskkill", args, {
    windowsHide: true,
    stdio: "ignore",
  });
  taskkill.on("error", () => {
    /* taskkill is missing or the tree already exited. */
  });
}

/**
 * Windows has no process groups or signals: child.kill() only ends the direct
 * child, so `taskkill /T` is needed to also end processes it started. On
 * macOS and Linux a child spawned with `detached: ownProcessGroup()` leads its
 * own group, so signalling the negative pid reaches its children too. A child
 * that shares Pond's group has no group of its own, and only it is signalled.
 */
export function killProcessTree(
  child: KillableProcess,
  signal: NodeJS.Signals,
  deps: ProcessTreeKillDeps = {},
) {
  const {
    platform = process.platform,
    spawnTaskkill: run = spawnTaskkill,
    killGroup: signalGroup = killGroup,
  } = deps;
  if (platform === "win32" && child.pid) {
    try {
      run(["/pid", String(child.pid), "/T", "/F"]);
    } catch {
      /* The process may already have exited. */
    }
    return;
  }
  if (child.pid) {
    try {
      signalGroup(child.pid, signal);
      return;
    } catch {
      /* No group led by this pid: it shares Pond's group. */
    }
  }
  child.kill(signal);
}

const tracked = new Set<KillableProcess>();

/**
 * Remember a running child on Windows, which has no parent-death kill, so quit
 * can end children (and their children) that would otherwise outlive Pond and
 * lock the install directory.
 */
export function trackChildProcess(
  child: TrackableProcess,
  platform: NodeJS.Platform = process.platform,
) {
  if (platform !== "win32" || !child.pid) return;
  tracked.add(child);
  child.once("close", () => tracked.delete(child));
}

export function killTrackedProcessTrees(deps: ProcessTreeKillDeps = {}) {
  for (const child of tracked) killProcessTree(child, "SIGKILL", deps);
  tracked.clear();
}
