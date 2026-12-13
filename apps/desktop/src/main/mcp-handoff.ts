import { existsSync } from "node:fs";
import { posix } from "node:path";
import { app } from "electron";

export interface McpHandoffInput {
  argv: ReadonlyArray<string>;
  platform: NodeJS.Platform;
  packaged: boolean;
  resourcesPath: string;
  canExec: boolean;
  hasLauncher: (path: string) => boolean;
}

/**
 * The `pond-mcp` launcher that a `Pond --mcp` process should become, or null to serve MCP inside Electron.
 * Client configs written before 2.9.2 still start `Contents/MacOS/Pond --mcp`, which boots Chromium's GPU,
 * network and renderer helpers for a server that only speaks stdio. Packaged macOS builds ship the launcher;
 * development builds, Windows and Linux don't, so they keep the in-Electron server.
 */
export function mcpHandoffTarget(input: McpHandoffInput): string | null {
  if (!input.argv.includes("--mcp")) return null;
  /** `--server --mcp` is a usage error that server mode reports. */
  if (input.argv.includes("--server")) return null;
  if (input.platform !== "darwin" || !input.packaged || !input.canExec) {
    return null;
  }
  if (!input.resourcesPath) return null;
  /** macOS paths, even when the decision is tested on Windows. */
  const launcher = posix.join(input.resourcesPath, "pond-mcp");
  return input.hasLauncher(launcher) ? launcher : null;
}

/**
 * Replaces this process with the `pond-mcp` launcher when `mcpHandoffTarget` names one. `execve` keeps the
 * pid and stdio, so the client's pipes, signals and exit code reach the plain Node server unchanged, and
 * Chromium never starts. Returns only if there is no launcher or the exec fails.
 */
export function handOffMcpToLauncher(): void {
  const launcher = mcpHandoffTarget({
    argv: process.argv,
    platform: process.platform,
    packaged: app.isPackaged,
    resourcesPath: process.resourcesPath,
    canExec: process.execve !== undefined,
    hasLauncher: existsSync,
  });
  if (!launcher) return;
  /**
   * Electron has already registered this pid with macOS as a foreground Pond, and `execve` keeps the pid.
   * The server never finishes launching, so its Dock icon would bounce for as long as the client runs.
   */
  app.dock?.hide();
  try {
    process.execve?.(launcher, [launcher], process.env);
  } catch (cause) {
    process.stderr.write(
      `[pond mcp] Couldn't start ${launcher}, serving MCP inside Pond instead: ${String(cause)}\n`,
    );
  }
}
