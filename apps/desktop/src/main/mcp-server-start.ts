import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import log from "electron-log/main.js";
import { APP_EXECUTABLE_ENV, appPath } from "./app-paths";
import { startPondMcp } from "./core/agent/mcp";
import { ensureDefaultLibrary } from "./core/ensure-default-library";
import {
  bundledFfmpegPath,
  bundledFfprobePath,
  FFMPEG_PATH_ENV,
  FFPROBE_PATH_ENV,
} from "./core/refresh/binaries";
import { closeDb } from "./db";
import { readLibraryPointer } from "./lib/library-pointer";
import { limitSharpMemory } from "./lib/sharp-memory";
import { resolveLogFile } from "./logging";
import { resolvePaths } from "./paths";

export async function startStandaloneMcp(version: string): Promise<void> {
  limitSharpMemory();
  /** stdout carries JSON-RPC, so nothing logs to the console. */
  log.transports.console.level = false;
  const logFile = resolveLogFile({
    getPath: appPath,
    setAppLogsPath: () => {},
  });
  if (logFile) log.transports.file.resolvePathFn = () => logFile;
  else log.transports.file.level = false;

  /** Without Electron's `app`, the resolver can't tell a packaged build, so ffmpeg and ffprobe are handed over the way queue workers receive them. */
  process.env[FFMPEG_PATH_ENV] ??= bundledFfmpegPath();
  process.env[FFPROBE_PATH_ENV] ??= bundledFfprobePath();
  /** An app bundle's MacOS folder holds only its main executable, whatever the bundle is named. */
  if (process.platform === "darwin" && process.resourcesPath) {
    const macos = join(process.resourcesPath, "..", "MacOS");
    const executable = existsSync(macos)
      ? readdirSync(macos).find((name) => !name.startsWith("."))
      : undefined;
    if (executable) process.env[APP_EXECUTABLE_ENV] ??= join(macos, executable);
  }

  try {
    const pointer = readLibraryPointer();
    if (pointer && !existsSync(pointer)) {
      log.warn("[pond mcp] Library is missing", pointer);
      process.exit(1);
    }
    ensureDefaultLibrary();
    resolvePaths();
  } catch (error) {
    log.error("[pond mcp] Library is unreadable", error);
    process.exit(1);
  }
  await startPondMcp(version, () => {
    closeDb();
    process.exit(0);
  });
}
