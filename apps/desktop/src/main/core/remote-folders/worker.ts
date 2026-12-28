import { createHash } from "node:crypto";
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
import { pipeline } from "node:stream/promises";
import { z } from "zod";
import { RemoteFolderError, remoteRequest, safeFileName } from "./types";
import type {
  RemoteFetch,
  RemoteFolderClient,
  RemoteFolderProblem,
  RemoteItem,
  RemoteRequestOptions,
} from "./types";

/** For each album or folder, the version of every item already imported. */
const RemoteCheckpoints = z.record(
  z.string(),
  z.record(z.string(), z.string()),
);
type RemoteCheckpoints = z.infer<typeof RemoteCheckpoints>;

const CHECK_EVERY_MS = 5 * 60_000;
const RETRY_FIRST_MS = 60_000;
/** A download that receives nothing for this long is ended. One that keeps arriving may take as long as it needs. */
const STALL_MS = 60_000;
/** Nothing larger is downloaded. It would fill the disk before the import could refuse it. */
const MAX_BYTES = 5 * 1024 ** 3;
/** A file the import refuses this many times is left alone until its contents change. */
const INGEST_TRIES = 3;
/** This many failures in a row end the round: the addresses expired or the connection dropped. */
const ROUND_FAILURES = 3;
/** Marks, in the checkpoints, a version Pond gave up on rather than imported. */
const GAVE_UP = "!";
/** The file in a Library that holds the checkpoints of every album and folder from a link. */
export const REMOTE_CHECKPOINT_FILE = "auto-import-remote.json";

/** One item after its download: where the file is, or why there is none. */
interface Fetched {
  item: RemoteItem;
  staging: string | null;
  path: string | null;
  tooLarge: boolean;
}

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
  stallMs?: number;
  maxBytes?: number;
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
 * Forgets the files Pond gave up on in one album or folder, so adding it again
 * tries them again. What was imported stays imported.
 */
export async function forgetGivenUp(
  checkpointPath: string,
  key: string,
): Promise<void> {
  const all = await readCheckpoints(checkpointPath);
  const entries = Object.entries(all[key] ?? {});
  const kept = entries.filter(([, version]) => !version.startsWith(GAVE_UP));
  if (kept.length === entries.length) return;
  await writeCheckpoints(checkpointPath, {
    ...all,
    [key]: Object.fromEntries(kept),
  });
}

/**
 * Imports what an album or folder holds that this Library hasn't had yet, then
 * looks again every few minutes.
 *
 * Reading the list and downloading a file run in the background, so a call to
 * `scan` never waits on the network and folders on disk keep their turn. Only
 * the import of a file that has arrived runs inside `scan`, where it can't
 * write the Library's checkpoints and log at the same time as another folder.
 */
export async function createRemoteImportWorker(
  options: RemoteImportWorkerOptions,
) {
  const now = options.now ?? Date.now;
  const fetcher = options.fetch ?? fetch;
  const checkEvery = options.checkEveryMs ?? CHECK_EVERY_MS;
  const stallMs = options.stallMs ?? STALL_MS;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  let done = (await readCheckpoints(options.checkpointPath))[options.key] ?? {};
  let queue: Array<RemoteItem> = [];
  const failures = new Map<string, { count: number; retryAt: number }>();
  /** How often the import itself refused each file, apart from downloads that didn't arrive. */
  const refusals = new Map<string, number>();
  let nextReadAt = 0;
  let readFailures = 0;
  let roundFailures = 0;
  let stopped = false;
  const stopping = new AbortController();
  let active: Promise<void> = Promise.resolve();
  let reading: Promise<void> | null = null;
  let downloading: Promise<void> | null = null;
  let fetched: Fetched | null = null;

  function settled(item: RemoteItem): boolean {
    const version = done[item.id];
    return version === item.version || version === `${GAVE_UP}${item.version}`;
  }

  async function read(): Promise<void> {
    try {
      const { name, items } = await options.client.list();
      if (stopped) return;
      readFailures = 0;
      roundFailures = 0;
      nextReadAt = now() + checkEvery;
      queue = items.filter(
        (item) =>
          !settled(item) && (failures.get(item.id)?.retryAt ?? 0) <= now(),
      );
      await options.onRead?.({ name });
    } catch (error) {
      if (stopped) return;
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

  /** The path of the downloaded file, or null when it is over the size limit. */
  async function download(
    item: RemoteItem,
    staging: string,
  ): Promise<string | null> {
    const stall = new AbortController();
    const timer = setTimeout(() => stall.abort(), stallMs);
    const signal = AbortSignal.any([stopping.signal, stall.signal]);
    /** Whatever is waiting ends with the download, whether or not it listens to the signal. */
    const ended = new Promise<"ended">((resolve) => {
      /** Stopping can come first, before the download has begun. */
      if (signal.aborted) resolve("ended");
      else
        signal.addEventListener("abort", () => resolve("ended"), {
          once: true,
        });
    });
    let tooLarge = false;
    try {
      /** Asking for the address can renew a sign-in, which stopping doesn't wait for either. */
      const source = await Promise.race([item.download(), ended]);
      if (source === "ended") throw new Error("The download ended.");
      const request: RemoteRequestOptions = { signal, timeoutMs: null };
      if (source.headers) request.headers = source.headers;
      const response = await remoteRequest(
        fetcher,
        source.url,
        source.hosts,
        request,
      );
      if (!response.ok || !response.body) {
        throw new RemoteFolderError("unreachable");
      }
      const reader = response.body.getReader();
      if (Number(response.headers.get("content-length")) > maxBytes) {
        await reader.cancel();
        return null;
      }
      const path = join(
        staging,
        safeFileName(source.name ?? item.name, item.id),
      );
      /** `pipeline` hears the file's errors from the start: a name too long to open, a full disk. */
      await pipeline(
        async function* chunks() {
          let bytes = 0;
          try {
            for (;;) {
              const chunk = await Promise.race([reader.read(), ended]);
              if (chunk === "ended") throw new Error("The download ended.");
              if (chunk.done) return;
              timer.refresh();
              bytes += chunk.value.byteLength;
              if (bytes > maxBytes) {
                tooLarge = true;
                throw new Error("The file is over the size limit.");
              }
              yield chunk.value;
            }
          } finally {
            await reader.cancel();
          }
        },
        createWriteStream(path),
        { signal },
      );
      return path;
    } catch (error) {
      if (tooLarge) return null;
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  /** Never rejects: what went wrong is carried to the next `scan`. */
  async function fetchItem(item: RemoteItem): Promise<Fetched> {
    let staging: string | null = null;
    try {
      staging = await mkdtemp(join(tmpdir(), "pond-remote-import-"));
      const path = await download(item, staging);
      return { item, staging, path, tooLarge: path === null };
    } catch {
      return { item, staging, path: null, tooLarge: false };
    }
  }

  async function checkpoint(item: RemoteItem, version: string): Promise<void> {
    done = { ...done, [item.id]: version };
    /** Other albums and folders share this file, so start from what it holds now. */
    const latest = await readCheckpoints(options.checkpointPath).catch(
      (): RemoteCheckpoints => ({}),
    );
    await writeCheckpoints(options.checkpointPath, {
      ...latest,
      [options.key]: { ...latest[options.key], ...done },
    });
  }

  async function failed(item: RemoteItem, giveUp: boolean): Promise<void> {
    const count = (failures.get(item.id)?.count ?? 0) + 1;
    if (giveUp) {
      failures.delete(item.id);
      refusals.delete(item.id);
      await checkpoint(item, `${GAVE_UP}${item.version}`).catch(() => {});
    } else {
      failures.set(item.id, {
        count,
        retryAt: now() + Math.min(checkEvery * 12, RETRY_FIRST_MS * 2 ** count),
      });
    }
    roundFailures += 1;
    if (roundFailures >= ROUND_FAILURES) {
      queue = [];
      nextReadAt = now() + RETRY_FIRST_MS;
    }
    /** Told once, not on every later try. */
    if (count === 1) await options.report?.({ name: item.name, ok: false });
  }

  async function importFetched({
    item,
    staging,
    path,
    tooLarge,
  }: Fetched): Promise<void> {
    try {
      if (!path) {
        /** A file that didn't arrive is tried again for as long as it is listed. */
        await failed(item, tooLarge);
        return;
      }
      const sourceId = `auto:${createHash("sha256")
        .update(`${options.key}\0${item.id}\0${item.version}`)
        .digest("hex")}`;
      const result = await options.ingest({ path, sourceId });
      if (!result.ok || !result.id) {
        /** A file the import refuses is the same file next time, so it isn't downloaded forever. */
        const refused = (refusals.get(item.id) ?? 0) + 1;
        refusals.set(item.id, refused);
        await failed(item, refused >= INGEST_TRIES);
        return;
      }
      await checkpoint(item, item.version);
      failures.delete(item.id);
      refusals.delete(item.id);
      roundFailures = 0;
      await options.report?.({ name: item.name, ok: true, id: result.id });
    } catch {
      await failed(item, false);
    } finally {
      if (staging) await rm(staging, { recursive: true, force: true });
    }
  }

  async function scan(): Promise<void> {
    if (stopped) return;
    if (fetched) {
      const arrived = fetched;
      fetched = null;
      await importFetched(arrived);
      return;
    }
    if (downloading || reading) return;
    const item = queue.shift();
    if (item) {
      downloading = fetchItem(item).then((result) => {
        fetched = result;
        downloading = null;
      });
      return;
    }
    if (now() < nextReadAt) return;
    reading = read()
      .catch(() => {})
      .then(() => {
        reading = null;
      });
  }

  return {
    /** Call once a second, as for a folder on disk. It returns without waiting on the network. */
    scan() {
      active = active.catch(() => {}).then(scan);
      return active;
    },
    /** Resolves once nothing is being read or downloaded. */
    async idle() {
      await reading;
      await downloading;
    },
    /** Ends a download in flight, so pausing, removing and quitting never wait for one. */
    async stop() {
      stopped = true;
      stopping.abort();
      await active.catch(() => {});
      await downloading;
      const left = fetched;
      fetched = null;
      if (left?.staging) {
        await rm(left.staging, { recursive: true, force: true });
      }
    },
  };
}
