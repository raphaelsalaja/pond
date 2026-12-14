import { randomBytes } from "node:crypto";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  open,
  readdir,
  rename,
  rm,
  rmdir,
  stat,
} from "node:fs/promises";
import { dirname, join } from "node:path";
import { pipeline } from "node:stream/promises";

export interface FileStat {
  size: number;
  mtimeMs: number;
}

/** The Library folder as the engine sees it. Paths are relative, `/`-separated and NFC. */
export interface LocalFiles {
  walk(): AsyncIterable<{ path: string } & FileStat>;
  stat(path: string): Promise<FileStat | null>;
  read(path: string, offset: number, length: number): Promise<Uint8Array>;
  /** Replaces the file at once, so readers never see half of it, and creates its folders. */
  write(path: string, parts: AsyncIterable<Uint8Array>): Promise<FileStat>;
  /** Removes the file, then any folders it leaves empty. */
  remove(path: string): Promise<void>;
}

/** Downloads are written here first, then moved into place. */
export const SYNC_TEMP_FOLDER = ".pond-sync-tmp";

/** Hidden names hold staging and system files, which never sync. */
export function syncsByDefault(path: string): boolean {
  return path
    .replace(/\/$/, "")
    .split("/")
    .every((part) => part.length > 0 && !part.startsWith("."));
}

export interface NodeFilesOptions {
  /** Whether a file or folder takes part in sync. Folders are asked with a trailing `/`. */
  include?: (path: string) => boolean;
  /** Moves the finished download into place; Windows may need retries while another process holds the file. */
  rename?: (from: string, to: string) => Promise<void>;
}

function isMissing(cause: unknown): boolean {
  return cause instanceof Error && "code" in cause && cause.code === "ENOENT";
}

export function createNodeFiles(
  root: string,
  options: NodeFilesOptions = {},
): LocalFiles {
  const include = options.include ?? syncsByDefault;
  const move = options.rename ?? rename;
  const native = (path: string) => join(root, ...path.split("/"));

  async function* walkFolder(
    relative: string,
  ): AsyncGenerator<{ path: string } & FileStat> {
    let names;
    try {
      names = await readdir(relative ? native(relative) : root, {
        withFileTypes: true,
      });
    } catch (cause) {
      if (isMissing(cause)) return;
      throw cause;
    }
    for (const item of names) {
      const path = (
        relative ? `${relative}/${item.name}` : item.name
      ).normalize("NFC");
      if (item.isDirectory()) {
        if (include(`${path}/`)) yield* walkFolder(path);
      } else if (item.isFile() && include(path)) {
        const info = await stat(native(path)).catch((cause: unknown) => {
          if (isMissing(cause)) return null;
          throw cause;
        });
        if (info) yield { path, size: info.size, mtimeMs: info.mtimeMs };
      }
    }
  }

  return {
    walk: () => walkFolder(""),
    async stat(path) {
      try {
        const info = await stat(native(path));
        return info.isFile()
          ? { size: info.size, mtimeMs: info.mtimeMs }
          : null;
      } catch (cause) {
        if (isMissing(cause)) return null;
        throw cause;
      }
    },
    async read(path, offset, length) {
      const handle = await open(native(path), "r");
      try {
        const buffer = Buffer.alloc(length);
        const { bytesRead } = await handle.read(buffer, 0, length, offset);
        return new Uint8Array(buffer.subarray(0, bytesRead));
      } finally {
        await handle.close();
      }
    },
    async write(path, parts) {
      const temp = join(root, SYNC_TEMP_FOLDER, randomBytes(8).toString("hex"));
      await mkdir(dirname(temp), { recursive: true });
      try {
        await pipeline(parts, createWriteStream(temp));
        await mkdir(dirname(native(path)), { recursive: true });
        await move(temp, native(path));
      } catch (cause) {
        await rm(temp, { force: true });
        throw cause;
      }
      const info = await stat(native(path));
      return { size: info.size, mtimeMs: info.mtimeMs };
    },
    async remove(path) {
      await rm(native(path), { force: true });
      let folder = dirname(native(path));
      while (folder.length > root.length && folder.startsWith(root)) {
        try {
          await rmdir(folder);
        } catch {
          return;
        }
        folder = dirname(folder);
      }
    },
  };
}
