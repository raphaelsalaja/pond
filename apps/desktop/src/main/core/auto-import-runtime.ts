import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { WatchedFolder } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import { labelWork } from "../lib/main-thread-work";
import { createAutoImportWorker } from "./auto-import-worker";
import type { AutoImportWorkerOptions } from "./auto-import-worker";
import { entryFolderId, pathOverlap } from "./watched-folders";
import type { WatchedFolderEdit } from "./watched-folders";

const AutoImportLogSchema = z.object({
  entries: z.array(
    z.object({
      at: z.number(),
      name: z.string(),
      mode: z.enum(["copy", "move"]),
      ok: z.boolean(),
      id: z.string().optional(),
      /** Absent on entries from before Pond watched several folders. */
      folderId: z.string().optional(),
    }),
  ),
});
type AutoImportLog = z.infer<typeof AutoImportLogSchema>;
type AutoImportLogEntry = AutoImportLog["entries"][number];

const LOG_LIMIT = 200;

type AutoImportWorker = Awaited<ReturnType<typeof createAutoImportWorker>>;

/** What watching folders needs from the rest of the app. */
export interface AutoImportHost {
  libraryRoot(): string;
  readFolders(): Promise<ReadonlyArray<WatchedFolder>>;
  writeFolders(folders: ReadonlyArray<WatchedFolder>): Promise<void>;
  /** Imports one file as a Save owned by the folder it came from. */
  ingest(
    input: Parameters<AutoImportWorkerOptions["ingest"]>[0] & {
      folderId: string;
    },
  ): ReturnType<AutoImportWorkerOptions["ingest"]>;
  trash: AutoImportWorkerOptions["trash"];
  /** Runs after a file is imported, to tell the person. */
  imported(): Promise<void>;
}

export interface WatchedFolderStatus extends WatchedFolder {
  history: Array<AutoImportLogEntry>;
}

function logPath(root: string): string {
  return join(root, "auto-import-log.json");
}

async function readLogFile(root: string): Promise<AutoImportLog> {
  let raw: string;
  try {
    raw = await readFile(logPath(root), "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { entries: [] };
    }
    throw error;
  }
  return AutoImportLogSchema.parse(JSON.parse(raw));
}

async function appendLog(
  root: string,
  entry: AutoImportLogEntry,
): Promise<void> {
  try {
    const history = await readLogFile(root);
    history.entries = [entry, ...history.entries].slice(0, LOG_LIMIT);
    await mkdir(root, { recursive: true });
    await writeFile(logPath(root), JSON.stringify(history, null, 2));
  } catch (error) {
    log.warn("[pond auto-import] import log not updated", error);
  }
}

/**
 * Nested folders saved before Pond refused them would scan the same files
 * twice. The outer folder scans them; of two equal paths, the first does.
 */
function covered(
  folder: WatchedFolder,
  index: number,
  folders: ReadonlyArray<WatchedFolder>,
): boolean {
  return folders.some((other, otherIndex) => {
    const overlap = pathOverlap(folder.path, other.path);
    return overlap === "inside" || (overlap === "same" && otherIndex < index);
  });
}

/** Watches every enabled folder, each with its own mode, and logs imports per folder. */
export function createAutoImport(host: AutoImportHost) {
  let workers: Array<AutoImportWorker> = [];
  let timer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;
  let edits: Promise<void> = Promise.resolve();

  function createFolderWorker(
    folder: WatchedFolder,
    root: string,
  ): Promise<AutoImportWorker> {
    return createAutoImportWorker({
      directory: resolve(folder.path),
      checkpointPath: join(root, "auto-import-checkpoints.json"),
      seenPath: join(root, "auto-import-seen.json"),
      mode: folder.mode,
      async ingest(input) {
        if (resolve(host.libraryRoot()) !== root) {
          throw new Error("The import library changed.");
        }
        return host.ingest({ ...input, folderId: folder.id });
      },
      trash: host.trash,
      async report(entry) {
        await appendLog(root, {
          ...entry,
          at: Date.now(),
          mode: folder.mode,
          folderId: folder.id,
        });
        if (entry.ok) {
          await host
            .imported()
            .catch((cause: unknown) =>
              log.warn("[pond auto-import] feedback failed", cause),
            );
        }
      },
    });
  }

  async function stop(): Promise<void> {
    generation += 1;
    if (timer) clearInterval(timer);
    timer = null;
    const previous = workers;
    workers = [];
    await Promise.all(previous.map((worker) => worker.stop()));
  }

  /** One tick scans the folders in turn, so they never write the shared checkpoints and log at once. */
  async function start(): Promise<void> {
    const stopping = stop();
    /** Taken before waiting, so of two starts at once only the last one watches. */
    const current = generation;
    await stopping;
    if (current !== generation) return;
    const root = resolve(host.libraryRoot());
    const folders = await host.readFolders();
    if (current !== generation) return;
    const started: Array<AutoImportWorker> = [];
    const enabled = folders.filter((folder) => {
      if (!folder.enabled) return false;
      if (pathOverlap(folder.path, root)) {
        log.warn("[pond auto-import] watched folder overlaps the library");
        return false;
      }
      return true;
    });
    for (const [index, folder] of enabled.entries()) {
      if (covered(folder, index, enabled)) {
        log.warn("[pond auto-import] watched folder is inside another");
        continue;
      }
      started.push(await createFolderWorker(folder, root));
      if (current !== generation) break;
    }
    if (current !== generation || started.length === 0) {
      await Promise.all(started.map((worker) => worker.stop()));
      return;
    }
    workers = started;
    let scanning = false;
    const tick = async () => {
      if (scanning || current !== generation) return;
      scanning = true;
      try {
        for (const worker of started) {
          if (current !== generation) return;
          try {
            await worker.scan();
          } catch (error) {
            log.warn("[pond auto-import] scan failed", error);
          }
        }
      } finally {
        scanning = false;
      }
    };
    await labelWork("auto-import", tick);
    if (current === generation)
      timer = setInterval(() => void labelWork("auto-import", tick), 1000);
  }

  /** Each watched folder with the imports logged for it, newest first. */
  async function status(): Promise<{ folders: Array<WatchedFolderStatus> }> {
    const folders = await host.readFolders();
    const { entries } = await readLogFile(host.libraryRoot());
    return {
      folders: folders.map((folder) => ({
        ...folder,
        history: entries.filter((entry) => entryFolderId(entry) === folder.id),
      })),
    };
  }

  /**
   * Applies one edit to the watched folders and saves it, one edit at a time so
   * two quick changes can't drop each other. Restarts watching when it changed anything.
   */
  function edit<Result>(
    change: (
      folders: ReadonlyArray<WatchedFolder>,
    ) => WatchedFolderEdit<Result>,
  ): Promise<Result> {
    const run = edits.then(async () => {
      const folders = await host.readFolders();
      const next = change(folders);
      if (next.folders !== folders) {
        await host.writeFolders(next.folders);
        await start();
      }
      return next.result;
    });
    edits = run.then(
      () => {},
      () => {},
    );
    return run;
  }

  return { start, stop, status, edit };
}
