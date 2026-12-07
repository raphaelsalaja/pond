import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { isProcessAlive } from "../../single-instance";

const SESSIONS_DIR = "mcp-sessions";

/** Chromium keeps the key that encrypts secrets on Windows here. */
const LOCAL_STATE_FILE = "Local State";

interface McpSessionDataInput {
  userData: string;
  /** Chromium profile of the desktop app. */
  appSessionData: string;
  pid?: number;
  isAlive?: (pid: number) => boolean;
}

interface McpSessionData {
  path: string;
  remove: () => void;
}

/** Windows refuses to delete files that are still open; the next MCP process tries again. */
function removeDir(path: string): void {
  try {
    rmSync(path, { recursive: true, force: true });
  } catch {
    /* Left for the next MCP process. */
  }
}

/**
 * Makes a Chromium profile for one `--mcp` process and removes those of processes that have exited.
 * @remarks LevelDB lets one process open a profile, so an MCP process in the app's profile leaves the app without saved `localStorage`.
 */
export function createMcpSessionData({
  userData,
  appSessionData,
  pid = process.pid,
  isAlive = isProcessAlive,
}: McpSessionDataInput): McpSessionData {
  const root = join(userData, SESSIONS_DIR);
  mkdirSync(root, { recursive: true });
  for (const name of readdirSync(root)) {
    const owner = Number(name);
    if (owner === pid || !isAlive(owner)) removeDir(join(root, name));
  }
  const path = join(root, String(pid));
  mkdirSync(path, { recursive: true });
  try {
    copyFileSync(
      join(appSessionData, LOCAL_STATE_FILE),
      join(path, LOCAL_STATE_FILE),
    );
  } catch {
    /* Pond has not run yet. Without the key this process can't read secrets, and it never writes any. */
  }
  return { path, remove: () => removeDir(path) };
}
