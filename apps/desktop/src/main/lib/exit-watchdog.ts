import { spawn } from "node:child_process";

/** A normal exit can take over ten seconds. */
const EXIT_STALL_MS = 15_000;

/**
 * Ends the parent if it outlives the deadline.
 * On macOS and Linux `process.ppid` changes as soon as the parent dies. On Windows libuv's job object ends this process with its parent. Either way the pid can't have passed to another process.
 */
const WATCH_PARENT = `
const [pid, ms] = process.argv.slice(1).map(Number);
const check = () => { if (process.ppid !== pid) process.exit(); };
check();
setInterval(check, 250);
setTimeout(() => { check(); process.kill(pid, "SIGKILL"); process.exit(); }, ms);
`;

export interface ExitWatchdogOptions {
  stallMs?: number;
  onError: (error: Error) => void;
}

/**
 * Kills this process from outside if it is still running after `stallMs`.
 * @remarks Electron ends its Node environment before Chromium shuts down, so no timer, worker, or pipe here survives to catch a stuck shutdown. The child must not be `detached`, which would take it out of the Windows job object.
 */
export function armExitWatchdog({
  stallMs = EXIT_STALL_MS,
  onError,
}: ExitWatchdogOptions): void {
  const child = spawn(
    process.execPath,
    ["-e", WATCH_PARENT, String(process.pid), String(stallMs)],
    {
      stdio: "ignore",
      windowsHide: true,
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
    },
  );
  child.once("error", onError);
  child.unref();
}
