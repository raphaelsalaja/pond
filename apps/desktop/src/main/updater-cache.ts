import { lstat, readdir, readFile, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { compareVersions } from "@pond/schema/changelog";
import { parse } from "yaml";
import { z } from "zod";

const ARCHITECTURE_SUFFIX = /-(arm64|ia32|universal|x64)(?=\.)/i;
const ARTIFACT_VERSION = /\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?/;
const CURRENT_VERSION =
  /^\d+\.\d+\.\d+(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const INTERRUPTED_DOWNLOAD = /^(?:\d+-)?temp-/;

const UpdateConfigSchema = z.object({ updaterCacheDirName: z.string() });
const PendingUpdateInfoSchema = z.object({ fileName: z.string() });

export type UpdaterCacheCleanupAction =
  | "kept-newer"
  | "kept-unknown"
  | "missing"
  | "removed-stale"
  | "removed-incomplete";

export interface UpdaterCacheCleanupResult {
  action: UpdaterCacheCleanupAction;
  removedBytes: number;
  version?: string;
}

interface ResolveUpdaterCacheDirOptions {
  resourcesPath: string;
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  home?: string;
}

function validPathSegment(value: string): boolean {
  return (
    value.length > 0 &&
    value !== "." &&
    value !== ".." &&
    !value.includes("/") &&
    !value.includes("\\")
  );
}

function baseCachePath(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv,
  home: string,
): string {
  if (platform === "win32") {
    return env.LOCALAPPDATA ?? join(home, "AppData", "Local");
  }
  if (platform === "darwin") return join(home, "Library", "Caches");
  return env.XDG_CACHE_HOME ?? join(home, ".cache");
}

/** Resolves the same cache directory electron-builder configures for electron-updater. */
export async function resolveUpdaterCacheDir({
  resourcesPath,
  platform = process.platform,
  env = process.env,
  home = homedir(),
}: ResolveUpdaterCacheDirOptions): Promise<string | null> {
  const source = await readFile(
    join(resourcesPath, "app-update.yml"),
    "utf8",
  ).catch(() => null);
  if (source === null) return null;

  let config: unknown;
  try {
    config = parse(source);
  } catch {
    return null;
  }
  const parsed = UpdateConfigSchema.safeParse(config);
  if (!parsed.success || !validPathSegment(parsed.data.updaterCacheDirName)) {
    return null;
  }
  return join(
    baseCachePath(platform, env, home),
    parsed.data.updaterCacheDirName,
  );
}

function artifactVersion(fileName: string): string | null {
  const withoutArchitecture = fileName.replace(ARCHITECTURE_SUFFIX, "");
  return ARTIFACT_VERSION.exec(withoutArchitecture)?.[0] ?? null;
}

async function pathSize(path: string): Promise<number> {
  const info = await lstat(path);
  if (!info.isDirectory()) return info.size;
  let total = info.size;
  for (const entry of await readdir(path)) {
    total += await pathSize(join(path, entry));
  }
  return total;
}

async function removePending(
  pendingDir: string,
  action: UpdaterCacheCleanupAction,
  version?: string,
): Promise<UpdaterCacheCleanupResult> {
  const removedBytes = await pathSize(pendingDir);
  await rm(pendingDir, { recursive: true, force: true });
  return { action, removedBytes, version };
}

async function pendingFileName(pendingDir: string): Promise<string | null> {
  const source = await readFile(
    join(pendingDir, "update-info.json"),
    "utf8",
  ).catch(() => null);
  if (source === null) return null;
  try {
    const info = PendingUpdateInfoSchema.safeParse(JSON.parse(source));
    return info.success && validPathSegment(info.data.fileName)
      ? info.data.fileName
      : null;
  } catch {
    return null;
  }
}

async function removeInterruptedDownloads(pendingDir: string): Promise<number> {
  let removedBytes = 0;
  for (const entry of await readdir(pendingDir, { withFileTypes: true })) {
    if (!INTERRUPTED_DOWNLOAD.test(entry.name)) continue;
    if (!entry.isFile() && !entry.isSymbolicLink()) continue;
    const path = join(pendingDir, entry.name);
    removedBytes += await lstat(path).then(
      (info) => info.size,
      () => 0,
    );
    await rm(path, { force: true });
  }
  return removedBytes;
}

/**
 * Removes the duplicated staged installer once it can no longer be installed.
 *
 * The cache root also holds electron-updater's differential-download baseline
 * (`update.zip`, `installer.exe`, or `package.7z`). That baseline is deliberately
 * left alone: only `pending/` is installer residue once its version is no newer
 * than the running app.
 */
export async function cleanupStaleUpdaterCache({
  cacheDir,
  currentVersion,
}: {
  cacheDir: string;
  currentVersion: string;
}): Promise<UpdaterCacheCleanupResult> {
  const pendingDir = join(cacheDir, "pending");
  const pending = await lstat(pendingDir).catch(() => null);
  if (!pending?.isDirectory()) {
    return { action: "missing", removedBytes: 0 };
  }

  const fileName = await pendingFileName(pendingDir);
  if (fileName === null) {
    return removePending(pendingDir, "removed-incomplete");
  }

  const version = artifactVersion(fileName);
  if (version === null || !CURRENT_VERSION.test(currentVersion)) {
    const removedBytes = await removeInterruptedDownloads(pendingDir);
    return {
      action: "kept-unknown",
      removedBytes,
      version: version ?? undefined,
    };
  }

  if (compareVersions(version, currentVersion) <= 0) {
    return removePending(pendingDir, "removed-stale", version);
  }

  const payload = await lstat(join(pendingDir, fileName)).catch(() => null);
  if (!payload?.isFile()) {
    return removePending(pendingDir, "removed-incomplete", version);
  }

  const removedBytes = await removeInterruptedDownloads(pendingDir);
  return { action: "kept-newer", removedBytes, version };
}
