import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import type { Stats } from "node:fs";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { z } from "zod";

const Checkpoints = z.record(z.string(), z.string());
type ImportCheckpoints = z.infer<typeof Checkpoints>;

/** What `stat` said about a file when its contents had this hash. */
const SeenFilesSchema = z.record(
  z.string(),
  z.object({
    hash: z.string(),
    size: z.number(),
    mtime: z.number(),
    ctime: z.number(),
  }),
);
type SeenFiles = z.infer<typeof SeenFilesSchema>;

/** A folder rests this many times as long as listing it took. */
const PAUSE_PER_SCAN = 20;
/** The caller asks once a second, so a slow folder rests for 10 seconds at most. */
const LONGEST_PAUSE_MS = 9000;

interface Observation {
  size: number;
  mtime: number;
  since: number;
  retryAt: number;
  failures: number;
  completed: boolean;
}

export interface AutoImportWorkerOptions {
  directory: string;
  checkpointPath: string;
  /** Kept apart from the checkpoints, which older versions read as plain hashes. */
  seenPath: string;
  mode: "copy" | "move";
  ingest(input: {
    path: string;
    sourceId: string;
  }): Promise<{ ok: boolean; id?: string }>;
  /** Moves a source file to the Trash after its import is durable. */
  trash(path: string): Promise<void>;
  report?(entry: { name: string; ok: boolean; id?: string }): Promise<void>;
  stableMs?: number;
  now?: () => number;
  hashFile?: (path: string) => Promise<string>;
  listFiles?: (directory: string) => Promise<Array<string>>;
}

async function digest(path: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) {
    if (Buffer.isBuffer(chunk)) {
      hash.update(chunk);
    }
  }
  return hash.digest("hex");
}

async function filesUnder(directory: string): Promise<Array<string>> {
  const files: Array<string> = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (entry.name.startsWith(".")) continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await filesUnder(path)));
    else if (entry.isFile()) files.push(path);
  }
  return files;
}

async function readCheckpoints(path: string): Promise<ImportCheckpoints> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
  return Checkpoints.parse(JSON.parse(raw));
}

/** Losing this file only costs reading files again, so any problem with it counts as empty. */
async function readSeen(path: string): Promise<SeenFiles> {
  try {
    return SeenFilesSchema.parse(JSON.parse(await readFile(path, "utf8")));
  } catch {
    return {};
  }
}

async function replaceJson(
  path: string,
  value: ImportCheckpoints | SeenFiles,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, JSON.stringify(value));
  await rename(temporary, path);
}

export async function createAutoImportWorker(options: AutoImportWorkerOptions) {
  const observations = new Map<string, Observation>();
  const now = options.now ?? Date.now;
  const hashFile = options.hashFile ?? digest;
  const listFiles = options.listFiles ?? filesUnder;
  let checkpoints = await readCheckpoints(options.checkpointPath);
  const seen = options.mode === "copy" ? await readSeen(options.seenPath) : {};
  let unsaved: SeenFiles = {};
  let finishedAt = 0;
  let pause = 0;
  /** Time the current scan spent hashing and importing, which must not slow the next one. */
  let importing = 0;
  /** Whether a file still has to stay the same for a while before it imports. */
  let settling = false;
  let stopped = false;
  let active: Promise<void> = Promise.resolve();

  /** Only copy mode skips the hash: in move mode it guards sending the file to the Trash. */
  function isUnchanged(path: string, details: Stats): boolean {
    const known = seen[path];
    return (
      options.mode === "copy" &&
      known !== undefined &&
      known.hash === checkpoints[path] &&
      known.size === details.size &&
      known.mtime === details.mtimeMs &&
      known.ctime === details.ctimeMs
    );
  }

  function remember(path: string, hash: string, details: Stats): void {
    if (options.mode !== "copy") return;
    unsaved[path] = {
      hash,
      size: details.size,
      mtime: details.mtimeMs,
      ctime: details.ctimeMs,
    };
  }

  /** Once a scan, not once a file: the whole file is rewritten each time. */
  async function saveSeen(): Promise<void> {
    if (Object.keys(unsaved).length === 0) return;
    Object.assign(seen, unsaved);
    /** Other folders' workers share this file too. */
    const latest = await readSeen(options.seenPath);
    try {
      await replaceJson(options.seenPath, { ...seen, ...latest, ...unsaved });
      unsaved = {};
    } catch {
      /** Kept in `unsaved`, so the next scan tries again. */
    }
  }

  async function scan() {
    const startedAt = now();
    const rested = startedAt - finishedAt;
    /** Negative when the system clock was set back. */
    if (rested >= 0 && rested < pause) return;
    importing = 0;
    settling = false;
    try {
      await scanFiles();
    } finally {
      finishedAt = now();
      pause = settling
        ? 0
        : Math.min(
            (finishedAt - startedAt - importing) * PAUSE_PER_SCAN,
            LONGEST_PAUSE_MS,
          );
      await saveSeen();
    }
  }

  async function scanFiles() {
    if (stopped) {
      return;
    }
    let paths: Array<string>;
    try {
      paths = await listFiles(options.directory);
    } catch {
      return;
    }
    const present = new Set(paths);
    for (const path of observations.keys())
      if (!present.has(path)) observations.delete(path);
    for (const path of paths) {
      if (stopped) return;
      const details = await stat(path).catch(() => null);
      if (!details?.isFile() || details.size === 0) continue;
      const previous = observations.get(path);
      if (
        !previous ||
        previous.size !== details.size ||
        previous.mtime !== details.mtimeMs
      ) {
        observations.set(path, {
          size: details.size,
          mtime: details.mtimeMs,
          since: now(),
          retryAt: 0,
          failures: 0,
          completed: false,
        });
        settling = true;
        continue;
      }
      if (previous.completed || now() < previous.retryAt) continue;
      if (now() - previous.since < (options.stableMs ?? 1500)) {
        settling = true;
        continue;
      }
      if (isUnchanged(path, details)) {
        previous.completed = true;
        continue;
      }
      const importStartedAt = now();
      let staging: string | undefined;
      try {
        const hash = await hashFile(path);
        if (checkpoints[path] === hash) {
          if (options.mode === "move") {
            const current = await stat(path);
            if (
              current.size === details.size &&
              current.mtimeMs === details.mtimeMs
            ) {
              await options.trash(path);
            }
          }
          remember(path, hash, details);
          previous.completed = true;
          continue;
        }
        staging = await mkdtemp(join(tmpdir(), "pond-auto-import-"));
        const snapshot = join(staging, basename(path));
        await copyFile(path, snapshot);
        const afterCopy = await stat(path);
        if (
          afterCopy.size !== details.size ||
          afterCopy.mtimeMs !== details.mtimeMs ||
          (await hashFile(snapshot)) !== hash
        ) {
          observations.delete(path);
          settling = true;
          continue;
        }
        if (stopped) return;
        const sourceId = `auto:${createHash("sha256").update(`${path}\0${hash}`).digest("hex")}`;
        const result = await options.ingest({ path: snapshot, sourceId });
        if (!result.ok || !result.id) {
          throw new Error("File import did not complete.");
        }
        /** Other folders' workers share this file, so start from what it holds now. */
        const latest = await readCheckpoints(options.checkpointPath).catch(
          () => checkpoints,
        );
        const next = { ...checkpoints, ...latest, [path]: hash };
        await replaceJson(options.checkpointPath, next);
        checkpoints = next;
        remember(path, hash, details);
        if (options.mode === "move") {
          const current = await stat(path).catch(() => null);
          if (
            current?.size === details.size &&
            current.mtimeMs === details.mtimeMs &&
            (await hashFile(path)) === hash
          ) {
            await options.trash(path);
          }
        }
        previous.failures = 0;
        previous.completed = true;
        await options.report?.({
          name: basename(path),
          ok: true,
          id: result.id,
        });
      } catch {
        previous.failures += 1;
        previous.retryAt =
          now() +
          Math.min(60_000, 1000 * 2 ** Math.min(previous.failures - 1, 6));
        await options.report?.({ name: basename(path), ok: false });
      } finally {
        if (staging) await rm(staging, { recursive: true, force: true });
        importing += now() - importStartedAt;
      }
    }
  }

  return {
    /** Call once a second: after a slow scan, calls do nothing until the folder has rested, unless a file is settling. */
    scan() {
      active = active.catch(() => {}).then(scan);
      return active;
    },
    async stop() {
      stopped = true;
      await active;
    },
  };
}
