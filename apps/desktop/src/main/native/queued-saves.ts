/**
 * Saves the browser extension sent while Pond was closed. The browser starts
 * `pond-native-host`, which can't reach Pond, so it keeps each `capture.queue` request as a
 * file in one folder. Pond hands every file to the capture queue, which records it in the
 * Library, then deletes the file.
 */
import { watch } from "node:fs";
import { mkdir, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import type { CaptureWebDraft } from "@pond/schema/capture";
import { nativeRequestSchema } from "@pond/schema/native";
import log from "electron-log/main.js";
import { renameWithRetry } from "../lib/rename-retry";

export type AcceptQueuedSave = (draft: CaptureWebDraft) => Promise<void>;

/** What one pass did: how many saves the capture queue took, and how many still wait in the folder. */
export interface QueuedSavesPass {
  taken: number;
  waiting: number;
}

/** Saves Pond can't read are moved here instead of deleted, since the extension was told they were kept. */
export const REJECTED_DIR = "rejected";

/** How many rejected saves stay on disk; the oldest go first. */
export const REJECTED_LIMIT = 50;

type QueuedSave =
  | { state: "ready"; draft: CaptureWebDraft }
  | { state: "rejected"; reason: string }
  /** The file couldn't be read this time, as when antivirus holds it. It is still a save. */
  | { state: "unreadable"; cause: unknown };

/** The host renames a finished file into place, so a name that starts with a dot is still being written. */
function isQueuedSave(name: string): boolean {
  return name.endsWith(".json") && !name.startsWith(".");
}

async function readQueuedSave(path: string): Promise<QueuedSave> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (cause) {
    return { state: "unreadable", cause };
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { state: "rejected", reason: "The file isn't JSON." };
  }
  const request = nativeRequestSchema.safeParse(value);
  if (!request.success) {
    const issue = request.error.issues[0];
    return {
      state: "rejected",
      reason: issue
        ? `${issue.path.join(".")}: ${issue.message}`
        : "The request doesn't match Pond's contract.",
    };
  }
  if (request.data.type !== "capture.queue") {
    return { state: "rejected", reason: "The request isn't a queued save." };
  }
  return { state: "ready", draft: request.data.draft };
}

/** Moves a save Pond can't read aside, then drops the oldest ones past the limit. */
async function reject(folder: string, name: string): Promise<void> {
  const rejected = join(folder, REJECTED_DIR);
  await mkdir(rejected, { recursive: true, mode: 0o700 });
  await renameWithRetry(join(folder, name), join(rejected, name));
  const kept = (await readdir(rejected)).filter(isQueuedSave).sort();
  for (const old of kept.slice(0, Math.max(0, kept.length - REJECTED_LIMIT))) {
    await rm(join(rejected, old), { force: true });
  }
}

async function drainNow(
  folder: string,
  accept: AcceptQueuedSave,
): Promise<QueuedSavesPass> {
  let names: Array<string>;
  try {
    names = await readdir(folder);
  } catch {
    return { taken: 0, waiting: 0 };
  }
  const pass: QueuedSavesPass = { taken: 0, waiting: 0 };
  /** The host names each file by when it arrived, so sorting keeps the order they were saved in. */
  for (const name of names.filter(isQueuedSave).sort()) {
    const path = join(folder, name);
    const save = await readQueuedSave(path);
    if (save.state === "unreadable") {
      log.warn("[pond native] couldn't read a queued save", {
        name,
        cause: save.cause,
      });
      pass.waiting += 1;
      continue;
    }
    if (save.state === "rejected") {
      log.warn("[pond native] set aside a queued save Pond can't read", {
        name,
        reason: save.reason,
      });
      try {
        await reject(folder, name);
      } catch (cause) {
        log.warn("[pond native] couldn't set a queued save aside", {
          name,
          cause,
        });
      }
      continue;
    }
    try {
      await accept(save.draft);
    } catch (cause) {
      log.warn("[pond native] couldn't take a queued save", { name, cause });
      pass.waiting += 1;
      continue;
    }
    pass.taken += 1;
    try {
      await rm(path, { force: true });
    } catch (cause) {
      /** The capture queue already has it, and taking the same draft again finds that job. */
      log.warn("[pond native] couldn't delete a queued save", { name, cause });
      pass.waiting += 1;
    }
  }
  return pass;
}

const draining = new Map<string, Promise<QueuedSavesPass>>();

/**
 * Hands every queued save to `accept`. One that can't be read right now, or that `accept`
 * refuses, stays for the next pass. One that isn't a queued save is moved to `rejected`.
 */
export function drainQueuedSaves(
  folder: string,
  accept: AcceptQueuedSave,
): Promise<QueuedSavesPass> {
  /** Launch and the watcher can both ask at once: the second waits, then finds nothing left. */
  const previous = draining.get(folder) ?? Promise.resolve();
  const next = previous.then(
    () => drainNow(folder, accept),
    () => drainNow(folder, accept),
  );
  draining.set(folder, next);
  void next.finally(() => {
    if (draining.get(folder) === next) draining.delete(folder);
  });
  return next;
}

const SETTLE_MS = 200;

export interface WatchQueuedSavesOptions {
  /** The wait before the first retry of a save that stayed behind. It doubles each time, up to `retryLimitMs`. */
  retryMs?: number;
  retryLimitMs?: number;
}

/**
 * Takes what is queued now, then whatever arrives later: a host that found the socket
 * closed a moment before Pond bound it writes its file after the first pass. A save that
 * stays behind is tried again on a timer that backs off, so it doesn't wait for the next
 * save or the next launch. Returns a function that stops watching.
 */
export async function watchQueuedSaves(
  folder: string,
  accept: AcceptQueuedSave,
  options: WatchQueuedSavesOptions = {},
): Promise<() => void> {
  const retryMs = options.retryMs ?? 5000;
  const retryLimitMs = options.retryLimitMs ?? 5 * 60_000;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let wait = retryMs;
  const schedule = (ms: number) => {
    if (stopped) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void pass(), ms);
    timer.unref?.();
  };
  const pass = async () => {
    timer = null;
    let waiting = 1;
    try {
      ({ waiting } = await drainQueuedSaves(folder, accept));
    } catch (cause) {
      log.warn("[pond native] queued saves failed", cause);
    }
    if (waiting === 0) {
      wait = retryMs;
      return;
    }
    /** A file that landed meanwhile has already set a sooner pass. */
    if (!timer) schedule(wait);
    wait = Math.min(wait * 2, retryLimitMs);
  };
  const watcher = watch(folder, (_event, name) => {
    /** Setting a save aside changes the folder too, and isn't a new save. */
    if (name === REJECTED_DIR) return;
    wait = retryMs;
    schedule(SETTLE_MS);
  });
  watcher.on("error", (cause) =>
    log.warn("[pond native] queued saves watcher failed", cause),
  );
  watcher.unref?.();
  await pass();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    watcher.close();
  };
}
