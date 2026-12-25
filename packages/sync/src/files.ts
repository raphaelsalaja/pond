import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  rmdir,
  stat,
} from "node:fs/promises";
import { basename, dirname, join, sep } from "node:path";
import { pipeline } from "node:stream/promises";

export interface FileStat {
  size: number;
  mtimeMs: number;
}

/** The Library folder as the engine sees it. Paths are relative, `/`-separated and NFC. */
export interface LocalFiles {
  /** Every file that takes part in sync. Throws when the Library folder itself is missing or unreadable. */
  walk(): AsyncIterable<{ path: string } & FileStat>;
  /** Whether a path takes part in sync. The engine never writes or deletes a path this refuses. */
  includes(path: string): boolean;
  stat(path: string): Promise<FileStat | null>;
  /**
   * How the file at `path` is spelled on disk, which differs only in case on a case-insensitive disk.
   * Null when there's no file there.
   */
  spelling(path: string): Promise<string | null>;
  read(path: string, offset: number, length: number): Promise<Uint8Array>;
  /**
   * Replaces the file at once, so readers never see half of it, and creates its folders.
   * Returns null without writing when the file no longer matches `expected`: changed, or
   * created when `expected` is null, while the download ran. The content is compared too,
   * since an edit can leave the size and modified time as they were.
   */
  write(
    path: string,
    parts: AsyncIterable<Uint8Array>,
    expected: (FileStat & { sha256: string }) | null,
  ): Promise<FileStat | null>;
  /** Renames a file whose name differs from `to` only in case. */
  rename(from: string, to: string): Promise<void>;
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

/** Thrown when the Library folder is missing, as when its drive is disconnected, so nothing reads as deleted. */
export class LibraryFolderMissingError extends Error {
  constructor(root: string) {
    super(
      `Pond can't find the Library folder at ${root}. Reconnect its drive or move it back.`,
    );
    this.name = "LibraryFolderMissingError";
  }
}

/** Thrown instead of writing or deleting through a folder that resolves outside the Library, such as a symlink. */
export class OutsideLibraryError extends Error {
  constructor(path: string) {
    super(`${path} leads outside the Library.`);
    this.name = "OutsideLibraryError";
  }
}

function isMissing(cause: unknown): boolean {
  return (
    cause instanceof Error &&
    "code" in cause &&
    (cause.code === "ENOENT" || cause.code === "ENOTDIR")
  );
}

function sameStat(a: FileStat | null, b: FileStat | null): boolean {
  if (!a || !b) return a === b;
  return a.size === b.size && a.mtimeMs === b.mtimeMs;
}

async function statAt(file: string): Promise<FileStat | null> {
  try {
    const info = await stat(file);
    return info.isFile() ? { size: info.size, mtimeMs: info.mtimeMs } : null;
  } catch (cause) {
    if (isMissing(cause)) return null;
    throw cause;
  }
}

/** How many files and folders the walk asks the disk about at once. */
const WALK_BATCH = 16;

type WalkedFile = { path: string } & FileStat;

/** A file or folder the walk hasn't asked the disk about yet: its path in sync, and where it is on disk. */
interface Unvisited {
  path: string;
  at: string;
  folder: boolean;
}

/** Like `Promise.all`, but waits for every item to finish before it throws. */
async function settleAll<T, R>(
  items: Array<T>,
  work: (item: T) => Promise<R>,
): Promise<Array<R>> {
  const results = await Promise.allSettled(items.map(work));
  return results.map((result) => {
    if (result.status === "rejected") throw result.reason;
    return result.value;
  });
}

export function createNodeFiles(
  root: string,
  options: NodeFilesOptions = {},
): LocalFiles {
  const include = options.include ?? syncsByDefault;
  const move = options.rename ?? rename;
  const native = (path: string) => join(root, ...path.split("/"));

  const statFile = (path: string) => statAt(native(path));

  async function hashFile(path: string): Promise<string> {
    const hash = createHash("sha256");
    await pipeline(createReadStream(native(path)), hash);
    return hash.digest("hex");
  }

  /**
   * Windows refuses to move a file onto a folder with EPERM, which reads like a permissions
   * problem. Every platform gets EISDIR instead, so the engine knows this path is a folder here.
   */
  async function assertNotFolder(path: string): Promise<void> {
    const info = await stat(native(path)).catch((cause: unknown) => {
      if (isMissing(cause)) return null;
      throw cause;
    });
    if (info?.isDirectory()) {
      throw Object.assign(new Error(`${path} is a folder here.`), {
        code: "EISDIR",
      });
    }
  }

  /**
   * Makes the folders above `path`. When one of them is a file here, as when another device made
   * it a folder, throws ENOTDIR on every platform, where Windows might say ENOENT or EEXIST.
   */
  async function makeParents(path: string): Promise<void> {
    try {
      await mkdir(dirname(native(path)), { recursive: true });
    } catch (cause) {
      const parts = path.split("/").slice(0, -1);
      for (let end = 1; end <= parts.length; end += 1) {
        const folder = parts.slice(0, end).join("/");
        const info = await stat(native(folder)).catch(() => null);
        if (info && !info.isDirectory()) {
          throw Object.assign(new Error(`${folder} is a file here.`), {
            code: "ENOTDIR",
          });
        }
      }
      throw cause;
    }
  }

  /**
   * Refuses a write or delete whose folder resolves outside the Library, as through a
   * symlinked folder. Checks the nearest folder that exists, before anything is created.
   */
  async function assertInside(path: string): Promise<void> {
    const realRoot = await realpath(root);
    let folder = dirname(native(path));
    for (;;) {
      try {
        await lstat(folder);
        break;
      } catch (cause) {
        if (!isMissing(cause) || folder.length <= root.length) throw cause;
        folder = dirname(folder);
      }
    }
    const real = await realpath(folder);
    if (real !== realRoot && !real.startsWith(`${realRoot}${sep}`)) {
      throw new OutsideLibraryError(path);
    }
  }

  /** The files and folders in `folder` that take part in sync. */
  async function readFolder(folder: Unvisited): Promise<Array<Unvisited>> {
    let items;
    try {
      items = await readdir(folder.at, { withFileTypes: true });
    } catch (cause) {
      /** A folder can vanish mid-walk, but a missing Library would read as every file deleted. */
      if (!folder.path) throw new LibraryFolderMissingError(root);
      if (isMissing(cause)) return [];
      throw cause;
    }
    const found: Array<Unvisited> = [];
    for (const item of items) {
      /** Opened by its NFC name too, as `stat` and `read` will be, so the walk never lists a file they can't find. */
      const name = item.name.normalize("NFC");
      const path = folder.path ? `${folder.path}/${name}` : name;
      const isFolder = item.isDirectory();
      /** A symlink is neither, so the walk never leaves the Library. */
      if (!isFolder && !item.isFile()) continue;
      if (include(isFolder ? `${path}/` : path)) {
        found.push({ path, at: join(folder.at, name), folder: isFolder });
      }
    }
    return found;
  }

  /** What takes a step's place in the walk: a folder's contents, or a file's stat unless it vanished. */
  async function visit(
    step: Unvisited | WalkedFile,
  ): Promise<Array<Unvisited | WalkedFile>> {
    if ("size" in step) return [step];
    if (step.folder) return readFolder(step);
    const info = await statAt(step.at);
    return info ? [{ path: step.path, ...info }] : [];
  }

  /**
   * Goes depth first, asking the disk about the next few steps together. Yields only between
   * batches, so nothing is still running when the caller stops early.
   */
  async function* walk(): AsyncGenerator<WalkedFile> {
    /** The next step is last. */
    const steps: Array<Unvisited | WalkedFile> = [
      { path: "", at: root, folder: true },
    ];
    while (steps.length > 0) {
      const batch = steps.splice(-WALK_BATCH).reverse();
      const visited = (await settleAll(batch, visit)).flat();
      for (const step of visited.reverse()) steps.push(step);
      for (
        let step = steps.at(-1);
        step && "size" in step;
        step = steps.at(-1)
      ) {
        steps.pop();
        yield step;
      }
    }
  }

  return {
    walk,
    includes(path) {
      const parts = path.split("/");
      return parts.every((_, index) =>
        include(
          index === parts.length - 1
            ? path
            : `${parts.slice(0, index + 1).join("/")}/`,
        ),
      );
    },
    stat: statFile,
    async spelling(path) {
      if (!(await statFile(path))) return null;
      const name = basename(native(path));
      let names: Array<string>;
      try {
        names = await readdir(dirname(native(path)));
      } catch (cause) {
        if (isMissing(cause)) return null;
        throw cause;
      }
      if (names.some((found) => found.normalize("NFC") === name)) return path;
      const folded = name.toLowerCase();
      const found = names.find(
        (candidate) => candidate.normalize("NFC").toLowerCase() === folded,
      );
      if (!found) return path;
      const slash = path.lastIndexOf("/");
      return `${path.slice(0, slash + 1)}${found.normalize("NFC")}`;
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
    async write(path, parts, expected) {
      await assertInside(path);
      const temp = join(root, SYNC_TEMP_FOLDER, randomBytes(8).toString("hex"));
      await mkdir(dirname(temp), { recursive: true });
      try {
        await pipeline(parts, createWriteStream(temp));
        await makeParents(path);
        await assertNotFolder(path);
        /** Checked again just before the move, so an edit made during the download survives. */
        if (
          !sameStat(await statFile(path), expected) ||
          (expected && (await hashFile(path)) !== expected.sha256)
        ) {
          await rm(temp, { force: true });
          return null;
        }
        await move(temp, native(path));
      } catch (cause) {
        await rm(temp, { force: true });
        throw cause;
      }
      const info = await stat(native(path));
      return { size: info.size, mtimeMs: info.mtimeMs };
    },
    async rename(from, to) {
      await assertInside(to);
      await rename(native(from), native(to));
    },
    async remove(path) {
      await assertInside(path);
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
