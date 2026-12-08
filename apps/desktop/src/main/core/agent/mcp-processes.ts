import { execFile } from "node:child_process";
import { basename, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import { isProcessAlive } from "../../single-instance";

const run = promisify(execFile);

/** An MCP process saves its state at once, but Electron can take over ten seconds more to exit. */
const GRACE_MS = 2000;
const KILL_MS = 1000;
const POLL_MS = 50;

/**
 * `Contents/Resources/pond-mcp` runs this script through Pond's helper app, so its command never names Pond's executable or `--mcp`.
 * Those servers don't hold up the installer, but they would go on serving the replaced version.
 */
function launcherHelper(execPath: string): string {
  const app = basename(execPath);
  return join(
    execPath,
    "../../Frameworks",
    `${app} Helper.app/Contents/MacOS/${app} Helper`,
  );
}

function launcherServerScript(execPath: string): string {
  return join(execPath, "../../Resources/app.asar/out/main/mcp-server.js");
}

async function mcpProcessIds(execPath: string): Promise<Array<number>> {
  const helper = launcherHelper(execPath);
  const serverScript = launcherServerScript(execPath);
  const { stdout } = await run(
    "ps",
    ["-x", "-ww", "-o", "pid=", "-o", "command="],
    { maxBuffer: 32 * 1024 * 1024 },
  );
  return stdout.split("\n").flatMap((line) => {
    const entry = line.trimStart();
    const gap = entry.indexOf(" ");
    const command = entry.slice(gap + 1).trimStart();
    if (
      command.startsWith(`${helper} `) &&
      command.endsWith(` ${serverScript}`)
    ) {
      return [Number(entry.slice(0, gap))];
    }
    if (!command.startsWith(`${execPath} `)) return [];
    const args = command.slice(execPath.length).trim().split(" ");
    return args.includes("--mcp") ? [Number(entry.slice(0, gap))] : [];
  });
}

function signalAll(pids: Array<number>, signal: NodeJS.Signals): void {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      /* It exited on its own. */
    }
  }
}

async function waitForExit(
  pids: Array<number>,
  ms: number,
): Promise<Array<number>> {
  const deadline = Date.now() + ms;
  let alive = pids.filter(isProcessAlive);
  while (alive.length > 0 && Date.now() < deadline) {
    await sleep(POLL_MS);
    alive = alive.filter(isProcessAlive);
  }
  return alive;
}

/**
 * Ends every MCP server of the app at `execPath`, whether started with `--mcp` or through its `pond-mcp` launcher, and resolves with how many there were.
 * @remarks macOS and Linux only; it reads the process list with `ps`.
 */
export async function endMcpProcesses(
  execPath: string,
  graceMs = GRACE_MS,
): Promise<number> {
  const pids = await mcpProcessIds(execPath);
  signalAll(pids, "SIGTERM");
  const stuck = await waitForExit(pids, graceMs);
  signalAll(stuck, "SIGKILL");
  await waitForExit(stuck, KILL_MS);
  return pids.length;
}
