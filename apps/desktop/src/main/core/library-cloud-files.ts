/** Brings down the files iCloud Drive hasn't downloaded yet that opening a Library reads, so the switch shows progress instead of hanging. */
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import log from "electron-log/main.js";
import pLimit from "p-limit";
import { INFO_FILE, SOURCE_FILE } from "../lib/library-format";
import { isSaveFolderName } from "../lib/library-sidecars";

/** What iCloud Drive reports for a file: its size, and the disk blocks its bytes take up. */
export interface CloudFileSize {
  size: number;
  blocks: number;
}

/** The file reads this module makes, injectable so tests can model iCloud placeholders. */
export interface LibraryFileAccess {
  listDirectory: (
    path: string,
  ) => Promise<Array<{ name: string; isFile: boolean; isDirectory: boolean }>>;
  size: (path: string) => Promise<CloudFileSize>;
  /** Reading a placeholder makes macOS download it before the read returns. */
  read: (path: string) => Promise<void>;
}

export interface CloudDownloadProgress {
  downloaded: number;
  total: number;
}

export type CloudDownloadResult =
  | { status: "local" }
  | { status: "downloaded"; total: number }
  | { status: "cancelled" };

const STAT_CONCURRENCY = 32;
/** iCloud downloads files one request each; a few at once is much faster than one after another. */
const DOWNLOAD_CONCURRENCY = 8;
const PROGRESS_INTERVAL_MS = 100;

const nodeFileAccess: LibraryFileAccess = {
  async listDirectory(path) {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => ({
      name: entry.name,
      isFile: entry.isFile(),
      isDirectory: entry.isDirectory(),
    }));
  },
  async size(path) {
    const stats = await stat(path);
    return { size: stats.size, blocks: stats.blocks };
  },
  async read(path) {
    await readFile(path);
  },
};

/** An iCloud Drive placeholder has its full size but no blocks on disk until macOS downloads it. */
export function isCloudPlaceholder(
  file: CloudFileSize,
  platform: NodeJS.Platform,
): boolean {
  return platform === "darwin" && file.size > 0 && file.blocks === 0;
}

/**
 * Downloads the Library files and each Save's records that iCloud Drive hasn't downloaded yet.
 * @remarks Originals stay in iCloud until something opens them; building the index only needs the records.
 */
export async function downloadLibraryIndexFiles(input: {
  root: string;
  platform: NodeJS.Platform;
  signal: AbortSignal;
  onProgress: (progress: CloudDownloadProgress) => void;
  files?: LibraryFileAccess;
}): Promise<CloudDownloadResult> {
  if (input.platform !== "darwin") return { status: "local" };
  const files = input.files ?? nodeFileAccess;

  const placeholders = await findPlaceholders(
    files,
    await indexFilePaths(files, input.root),
    input.platform,
  );
  if (placeholders.length === 0) return { status: "local" };
  if (input.signal.aborted) return { status: "cancelled" };

  const total = placeholders.length;
  let downloaded = 0;
  let reportedAt = 0;
  input.onProgress({ downloaded, total });
  log.info("[pond library] downloading from iCloud", {
    root: input.root,
    total,
  });

  const limit = pLimit(DOWNLOAD_CONCURRENCY);
  const download = Promise.all(
    placeholders.map((path) =>
      limit(async () => {
        if (input.signal.aborted) return;
        try {
          await files.read(path);
        } catch (error) {
          /** Building the index marks a record it can't read, so one missing file doesn't block the whole Library. */
          log.warn("[pond library] iCloud download failed", path, error);
        }
        downloaded += 1;
        const now = Date.now();
        if (downloaded === total || now - reportedAt >= PROGRESS_INTERVAL_MS) {
          reportedAt = now;
          input.onProgress({ downloaded, total });
        }
      }),
    ),
  );

  const cancelled = await Promise.race([
    download.then(() => false),
    abortion(input.signal).then(() => true),
  ]);
  if (cancelled || input.signal.aborted) {
    limit.clearQueue();
    return { status: "cancelled" };
  }
  return { status: "downloaded", total };
}

async function indexFilePaths(
  files: LibraryFileAccess,
  root: string,
): Promise<Array<string>> {
  const paths: Array<string> = [];
  for (const entry of await files.listDirectory(root)) {
    if (entry.isFile) paths.push(join(root, entry.name));
  }
  const savesDir = join(root, "items");
  const saves = await files.listDirectory(savesDir).catch(() => []);
  for (const entry of saves) {
    if (!entry.isDirectory || !isSaveFolderName(entry.name)) continue;
    const dir = join(savesDir, entry.name);
    paths.push(join(dir, INFO_FILE), join(dir, SOURCE_FILE));
  }
  return paths;
}

async function findPlaceholders(
  files: LibraryFileAccess,
  paths: Array<string>,
  platform: NodeJS.Platform,
): Promise<Array<string>> {
  const limit = pLimit(STAT_CONCURRENCY);
  const found = await Promise.all(
    paths.map((path) =>
      limit(async () => {
        const size = await files.size(path).catch(() => null);
        return size && isCloudPlaceholder(size, platform) ? path : null;
      }),
    ),
  );
  return found.filter((path): path is string => path !== null);
}

function abortion(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    signal.addEventListener("abort", () => resolve(), { once: true });
  });
}
