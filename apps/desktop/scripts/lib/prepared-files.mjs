/** Shares generated files between checkouts, so a new worktree copies them instead of generating them again. */

import { createHash, randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  copyFile,
  mkdir,
  readFile,
  rename,
  rm,
  stat,
  utimes,
} from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

export function preparedFilesRoot({
  env = process.env,
  home = homedir(),
  platform = process.platform,
} = {}) {
  const caches = platform === "darwin" ? "Library/Caches" : ".cache";
  return env.POND_PREPARED_FILES_DIR ?? join(home, caches, "Pond", "prepared");
}

/** Names a result by the bytes that went into it: source files, the script that ran, tool versions. */
export async function preparedKey({ files = [], values = [] }) {
  const hash = createHash("sha256");
  for (const value of values) hash.update(`${value.length}:${value}`);
  for (const file of files) {
    const bytes = await readFile(file);
    hash.update(`${bytes.length}:`).update(bytes);
  }
  return hash.digest("hex").slice(0, 32);
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

/**
 * Puts the file for `key` at `out`, calling `make(path)` only when no checkout has made it.
 * @returns whether `make` ran.
 */
export async function prepare({ key, out, make, root = preparedFilesRoot() }) {
  const shared = join(root, key);
  const made = !(await exists(shared));
  if (made) {
    const staging = join(root, `.${key}-${process.pid}-${randomUUID()}`);
    try {
      await mkdir(root, { recursive: true });
      await make(staging);
      await rename(staging, shared);
    } catch (error) {
      await rm(staging, { recursive: true, force: true });
      throw error;
    }
  }
  await mkdir(dirname(out), { recursive: true });
  await copyFile(shared, out, constants.COPYFILE_FICLONE);
  // A clone keeps the shared file's date, which can predate this checkout's sources.
  const now = new Date();
  await utimes(out, now, now);
  return made;
}
