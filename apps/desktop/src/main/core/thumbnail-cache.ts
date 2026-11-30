import { statSync } from "node:fs";
import type { Dirent } from "node:fs";
import { readdir, rm, rmdir, stat, utimes } from "node:fs/promises";
import { join } from "node:path";
import log from "electron-log/main.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A hit refreshes a thumbnail's mtime at most this often, so serving the grid never turns into a write per card. */
const TOUCH_AFTER_MS = 7 * DAY_MS;

/** A thumbnail no card has asked for in this long is removed; Pond makes it again on the next view. */
export const THUMBNAIL_MAX_IDLE_MS = 60 * DAY_MS;

/** A folder for a Save the index doesn't list yet may belong to one being created right now. */
const ORPHAN_GRACE_MS = DAY_MS;

export function thumbnailSaveDirName(saveId: string): string {
  return saveId.replaceAll(/[^a-zA-Z0-9_-]/g, "_");
}

/** Whether a thumbnail is cached, marking it as recently used for the sweep. */
export function hasCachedThumbnail(path: string, now = Date.now()): boolean {
  let modified: number;
  try {
    modified = statSync(path).mtimeMs;
  } catch {
    return false;
  }
  if (now - modified > TOUCH_AFTER_MS) {
    const time = new Date(now);
    void utimes(path, time, time).catch((cause: unknown) =>
      log.debug("[pond thumbnails] touch failed", path, cause),
    );
  }
  return true;
}

async function entries(dir: string): Promise<Array<Dirent>> {
  try {
    return await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

async function modifiedAt(path: string): Promise<number | null> {
  try {
    return (await stat(path)).mtimeMs;
  } catch {
    return null;
  }
}

async function sweepSaveDir(input: {
  dir: string;
  orphan: boolean;
  cutoff: number;
}): Promise<{ removed: number; freedBytes: number }> {
  let removed = 0;
  let freedBytes = 0;
  for (const entry of await entries(input.dir)) {
    if (!entry.isFile()) continue;
    const path = join(input.dir, entry.name);
    let info: { size: number; mtimeMs: number };
    try {
      info = await stat(path);
    } catch {
      continue;
    }
    if (!input.orphan && info.mtimeMs >= input.cutoff) continue;
    await rm(path, { force: true });
    removed += 1;
    freedBytes += info.size;
  }
  /** Fails while the folder still holds thumbnails, which is the point. */
  await rmdir(input.dir).catch(() => {});
  return { removed, freedBytes };
}

/**
 * Removes thumbnails of Saves that are gone from the open Library, and any thumbnail, in any Library, that no card has asked for within `maxIdleMs`.
 * @param root The folder holding one thumbnail folder per Library.
 */
export async function sweepThumbnailCache(input: {
  root: string;
  libraryId: string;
  liveSaveIds: ReadonlySet<string>;
  now?: number;
  maxIdleMs?: number;
}): Promise<{ removed: number; freedBytes: number }> {
  const now = input.now ?? Date.now();
  const cutoff = now - (input.maxIdleMs ?? THUMBNAIL_MAX_IDLE_MS);
  const live = new Set([...input.liveSaveIds].map(thumbnailSaveDirName));
  let removed = 0;
  let freedBytes = 0;
  for (const library of await entries(input.root)) {
    if (!library.isDirectory()) continue;
    const libraryDir = join(input.root, library.name);
    const open = library.name === input.libraryId;
    for (const save of await entries(libraryDir)) {
      if (!save.isDirectory()) continue;
      const dir = join(libraryDir, save.name);
      const dirModified = await modifiedAt(dir);
      const orphan =
        open &&
        !live.has(save.name) &&
        dirModified !== null &&
        now - dirModified > ORPHAN_GRACE_MS;
      const swept = await sweepSaveDir({ dir, orphan, cutoff });
      removed += swept.removed;
      freedBytes += swept.freedBytes;
    }
    if (!open) await rmdir(libraryDir).catch(() => {});
  }
  return { removed, freedBytes };
}
