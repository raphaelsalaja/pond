import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { RemoteFolder, WatchedFolder } from "@pond/schema/db";
import { remoteFolderKey } from "@shared/remote-folder-link";
import log from "electron-log/main.js";
import { z } from "zod";
import { labelWork } from "../lib/main-thread-work";
import { createAutoImportWorker } from "./auto-import-worker";
import type { AutoImportWorkerOptions } from "./auto-import-worker";
import type {
  RemoteFetch,
  RemoteFolderClient,
  RemoteFolderProblem,
} from "./remote-folders/types";
import {
  createRemoteImportWorker,
  REMOTE_CHECKPOINT_FILE,
} from "./remote-folders/worker";
import {
  entryFolderId,
  nameRemoteFolder,
  pathOverlap,
} from "./watched-folders";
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

/** The import log keeps this many entries, newest first. Older ones roll off. */
export const LOG_LIMIT = 200;

/** A folder on disk or one from a link: each call to `scan` does a little of its work. */
interface FolderWorker {
  scan(): Promise<void>;
  stop(): Promise<void>;
}

interface RemoteState {
  checkedAt: number;
  problem: RemoteFolderProblem | null;
}

/** What watching folders needs from the rest of the app. */
export interface AutoImportHost {
  libraryRoot(): string;
  /**
   * Keeps the Library the watching is started in. Every later scan runs through what this
   * returns, so a file found after another Library opens is still imported into the first.
   */
  scope?(): <T>(run: () => T) => T;
  /** Whether the Library the running code is in is still open. Inside a Library `libraryRoot` never changes, so only this tells a scan that its Library closed. */
  stillOpen?(): boolean;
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
  /** Reads an album or folder added from a link. Without it those folders stay idle. */
  remoteClient?(remote: RemoteFolder): RemoteFolderClient;
  /** Downloads the files of those albums and folders. Defaults to the network. */
  remoteFetch?: RemoteFetch;
}

export interface WatchedFolderStatus extends WatchedFolder {
  history: Array<AutoImportLogEntry>;
  /** When an album or folder from a link was last read, once it has been. */
  checkedAt?: number;
  /** Why the last read of it failed. */
  problem?: RemoteFolderProblem;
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
  if (folder.remote) return false;
  return folders.some((other, otherIndex) => {
    if (other.remote) return false;
    const overlap = pathOverlap(folder.path, other.path);
    return overlap === "inside" || (overlap === "same" && otherIndex < index);
  });
}

/** Watches every enabled folder, each with its own mode, and logs imports per folder. */
export function createAutoImport(host: AutoImportHost) {
  let workers: Array<FolderWorker> = [];
  const remoteStates = new Map<string, RemoteState>();
  let timer: ReturnType<typeof setInterval> | null = null;
  let generation = 0;
  let edits: Promise<void> = Promise.resolve();

  /** Whether the Library the running scan is in has closed. */
  const closed = (): boolean => host.stillOpen?.() === false;

  function createFolderWorker(
    folder: WatchedFolder,
    root: string,
  ): Promise<FolderWorker> | null {
    const shared = {
      async ingest(input: { path: string; sourceId: string }) {
        if (closed() || resolve(host.libraryRoot()) !== root) {
          throw new Error("The import library changed.");
        }
        return host.ingest({ ...input, folderId: folder.id });
      },
      async report(entry: { name: string; ok: boolean; id?: string }) {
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
    };
    if (folder.remote) {
      if (!host.remoteClient) return null;
      const remote: Parameters<typeof createRemoteImportWorker>[0] = {
        ...shared,
        key: remoteFolderKey(folder.remote),
        client: host.remoteClient(folder.remote),
        checkpointPath: join(root, REMOTE_CHECKPOINT_FILE),
        async onRead(result) {
          remoteStates.set(folder.id, {
            checkedAt: Date.now(),
            problem: "problem" in result ? result.problem : null,
          });
          /** Not awaited: an edit waiting for this scan to stop would wait for itself. */
          if ("name" in result) void saveName(folder.id, result.name);
        },
      };
      if (host.remoteFetch) remote.fetch = host.remoteFetch;
      return createRemoteImportWorker(remote);
    }
    return createAutoImportWorker({
      ...shared,
      directory: resolve(folder.path),
      checkpointPath: join(root, "auto-import-checkpoints.json"),
      seenPath: join(root, "auto-import-seen.json"),
      mode: folder.mode,
      trash: host.trash,
    });
  }

  /** Saves an album's or folder's new name without starting the watching over. */
  function saveName(id: string, name: string | null): Promise<void> {
    const run = edits.then(async () => {
      const next = nameRemoteFolder(await host.readFolders(), id, name);
      if (next.result) await host.writeFolders(next.folders);
    });
    edits = run.then(
      () => {},
      (cause: unknown) =>
        log.warn("[pond auto-import] folder name not saved", cause),
    );
    return edits;
  }

  async function stop(): Promise<void> {
    generation += 1;
    if (timer) clearInterval(timer);
    timer = null;
    const previous = workers;
    workers = [];
    await Promise.all(previous.map((worker) => worker.stop()));
  }

  /**
   * One tick scans the folders in turn, so they never write the shared checkpoints and log at once.
   * An album or folder from a link downloads between its turns, so it never holds the others up.
   */
  async function start(): Promise<void> {
    const stopping = stop();
    /** Taken before waiting, so of two starts at once only the last one watches. */
    const current = generation;
    await stopping;
    if (current !== generation) return;
    const scope = host.scope?.() ?? (<T>(run: () => T): T => run());
    const root = resolve(host.libraryRoot());
    const folders = await host.readFolders();
    if (current !== generation) return;
    const started: Array<FolderWorker> = [];
    for (const id of remoteStates.keys()) {
      if (!folders.some((folder) => folder.id === id)) remoteStates.delete(id);
    }
    const enabled = folders.filter((folder) => {
      if (!folder.enabled) return false;
      if (!folder.remote && pathOverlap(folder.path, root)) {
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
      const worker = await createFolderWorker(folder, root);
      if (worker) started.push(worker);
      if (current !== generation) break;
    }
    if (current !== generation || started.length === 0) {
      await Promise.all(started.map((worker) => worker.stop()));
      return;
    }
    workers = started;
    let scanning = false;
    const tick = async () => {
      /** A Library that closed has no more scans: the next start watches for the one that opened. */
      if (scanning || current !== generation || closed()) return;
      scanning = true;
      try {
        for (const worker of started) {
          if (current !== generation || closed()) return;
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
      timer = setInterval(
        () => void scope(() => labelWork("auto-import", tick)),
        1000,
      );
  }

  /** Each watched folder with the imports logged for it, newest first. */
  async function status(): Promise<{ folders: Array<WatchedFolderStatus> }> {
    const folders = await host.readFolders();
    const { entries } = await readLogFile(host.libraryRoot());
    return {
      folders: folders.map((folder) => {
        const status: WatchedFolderStatus = {
          ...folder,
          history: entries.filter(
            (entry) => entryFolderId(entry) === folder.id,
          ),
        };
        const state = remoteStates.get(folder.id);
        if (state) status.checkedAt = state.checkedAt;
        if (state?.problem) status.problem = state.problem;
        return status;
      }),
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
