import { createHash } from "node:crypto";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import {
  mkdir,
  mkdtemp,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { finished } from "node:stream/promises";
import { z } from "zod";
import { RemoteFolderError, remoteRequest, safeFileName } from "./types";
import type {
  RemoteFetch,
  RemoteFolderClient,
  RemoteFolderProblem,
  RemoteItem,
} from "./types";

/** For each album or folder, the version of every item already imported. */
const RemoteCheckpoints = z.record(
  z.string(),
  z.record(z.string(), z.string()),
);
type RemoteCheckpoints = z.infer<typeof RemoteCheckpoints>;

const CHECK_EVERY_MS = 5 * 60_000;
const RETRY_FIRST_MS = 60_000;
const DOWNLOAD_TIMEOUT_MS = 30 * 60_000;
/** This many failures in a row end the round: the addresses expired or the connection dropped. */
const ROUND_FAILURES = 3;

export interface RemoteImportWorkerOptions {
  /** Names the album or folder in the checkpoints, the same wherever it is added from. */
  key: string;
  client: RemoteFolderClient;
  checkpointPath: string;
  ingest(input: {
    path: string;
    sourceId: string;
  }): Promise<{ ok: boolean; id?: string }>;
  report?(entry: { name: string; ok: boolean; id?: string }): Promise<void>;
  /** Runs after each try at reading the album or folder. */
  onRead?(
    result: { name: string | null } | { problem: RemoteFolderProblem },
  ): Promise<void> | void;
  fetch?: RemoteFetch;
  now?: () => number;
  checkEveryMs?: number;
}

async function readCheckpoints(path: string): Promise<RemoteCheckpoints> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return {};
    }
    throw error;
  }
  return RemoteCheckpoints.parse(JSON.parse(raw));
}

async function writeCheckpoints(
  path: string,
  value: RemoteCheckpoints,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.tmp`;
  await writeFile(temporary, JSON.stringify(value));
  await rename(temporary, path);
}

/**
 * Imports what an album or folder holds that this Library hasn't had yet, then
 * looks again every few minutes. Each call does one thing, reading the list or
 * importing one item, so folders on disk keep their turn in between.
 */
export async function createRemoteImportWorker(
  options: RemoteImportWorkerOptions,
) {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const checkEvery = options.checkEveryMs ?? CHECK_EVERY_MS;
  let done = (await readCheckpoints(options.checkpointPath))[options.key] ?? {};
  let queue: Array<RemoteItem> = [];
  const failures = new Map<string, { count: number; retryAt: number }>();
  let nextReadAt = 0;
  let readFailures = 0;
  let roundFailures = 0;
  let stopped = false;
  let active: Promise<void> = Promise.resolve();

  async function read(): Promise<void> {
    try {
      const { name, items } = await options.client.list();
      readFailures = 0;
      roundFailures = 0;
      nextReadAt = now() + checkEvery;
      queue = items.filter(
        (item) =>
          done[item.id] !== item.version &&
          (failures.get(item.id)?.retryAt ?? 0) <= now(),
      );
      await options.onRead?.({ name });
    } catch (error) {
      readFailures += 1;
      nextReadAt =
        now() +
        Math.min(
          checkEvery,
          RETRY_FIRST_MS * 2 ** Math.min(readFailures - 1, 6),
        );
      await options.onRead?.({
        problem:
          error instanceof RemoteFolderError ? error.problem : "unreachable",
      });
    }
  }

  async function download(item: RemoteItem, staging: string): Promise<string> {
    const source = await item.download();
    const response = await remoteRequest(
      fetcher,
      source.url,
      source.headers ? { headers: source.headers } : {},
      DOWNLOAD_TIMEOUT_MS,
    );
    if (!response.ok || !response.body) {
      throw new RemoteFolderError("unreachable");
    }
    const path = join(staging, safeFileName(source.name ?? item.name, item.id));
    const file = createWriteStream(path);
    const reader = response.body.getReader();
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        if (!file.write(chunk.value)) await once(file, "drain");
      }
    } finally {
      file.end();
      await finished(file);
    }
    return path;
  }

  async function importItem(item: RemoteItem): Promise<void> {
    let staging: string | undefined;
    try {
      staging = await mkdtemp(join(tmpdir(), "pond-remote-import-"));
      const path = await download(item, staging);
      if (stopped) return;
      const sourceId = `auto:${createHash("sha256")
        .update(`${options.key}\0${item.id}\0${item.version}`)
        .digest("hex")}`;
      const result = await options.ingest({ path, sourceId });
      if (!result.ok || !result.id) {
        throw new Error("File import did not complete.");
      }
      done = { ...done, [item.id]: item.version };
      /** Other albums and folders share this file, so start from what it holds now. */
      const latest = await readCheckpoints(options.checkpointPath).catch(
        (): RemoteCheckpoints => ({}),
      );
      await writeCheckpoints(options.checkpointPath, {
        ...latest,
        [options.key]: { ...latest[options.key], ...done },
      });
      failures.delete(item.id);
      roundFailures = 0;
      await options.report?.({ name: item.name, ok: true, id: result.id });
    } catch {
      const count = (failures.get(item.id)?.count ?? 0) + 1;
      failures.set(item.id, {
        count,
        retryAt: now() + Math.min(checkEvery * 12, RETRY_FIRST_MS * 2 ** count),
      });
      roundFailures += 1;
      if (roundFailures >= ROUND_FAILURES) {
        queue = [];
        nextReadAt = now() + RETRY_FIRST_MS;
      }
      /** Told once, not on every later try. */
      if (count === 1) await options.report?.({ name: item.name, ok: false });
    } finally {
      if (staging) await rm(staging, { recursive: true, force: true });
    }
  }

  async function scan(): Promise<void> {
    if (stopped) return;
    const item = queue.shift();
    if (item) {
      await importItem(item);
      return;
    }
    if (now() >= nextReadAt) await read();
  }

  return {
    /** Call once a second, as for a folder on disk. */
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
