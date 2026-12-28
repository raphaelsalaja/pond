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

export type AcceptQueuedSave = (draft: CaptureWebDraft) => Promise<void>;

/** The host renames a finished file into place, so a name that starts with a dot is still being written. */
function isQueuedSave(name: string): boolean {
  return name.endsWith(".json") && !name.startsWith(".");
}

async function readQueuedSave(path: string): Promise<CaptureWebDraft | null> {
  try {
    const value: unknown = JSON.parse(await readFile(path, "utf8"));
    const request = nativeRequestSchema.safeParse(value);
    return request.success && request.data.type === "capture.queue"
      ? request.data.draft
      : null;
  } catch {
    return null;
  }
}

async function drainNow(
  folder: string,
  accept: AcceptQueuedSave,
): Promise<number> {
  let names: Array<string>;
  try {
    names = await readdir(folder);
  } catch {
    return 0;
  }
  let accepted = 0;
  /** The host names each file by when it arrived, so sorting keeps the order they were saved in. */
  for (const name of names.filter(isQueuedSave).sort()) {
    const path = join(folder, name);
    const draft = await readQueuedSave(path);
    if (!draft) {
      log.warn("[pond native] dropped a queued save Pond can't read", { name });
      await rm(path, { force: true });
      continue;
    }
    try {
      await accept(draft);
    } catch (cause) {
      log.warn("[pond native] couldn't take a queued save", { name, cause });
      continue;
    }
    await rm(path, { force: true });
    accepted += 1;
  }
  return accepted;
}

const draining = new Map<string, Promise<number>>();

/**
 * Hands every queued save to `accept` and returns how many it took. One that fails stays
 * for the next run; one that can't be read is deleted and logged.
 */
export function drainQueuedSaves(
  folder: string,
  accept: AcceptQueuedSave,
): Promise<number> {
  /** Launch and the watcher can both ask at once: the second waits, then finds nothing left. */
  const previous = draining.get(folder) ?? Promise.resolve(0);
  const next = previous.catch(() => 0).then(() => drainNow(folder, accept));
  draining.set(folder, next);
  void next.finally(() => {
    if (draining.get(folder) === next) draining.delete(folder);
  });
  return next;
}

const SETTLE_MS = 200;

/**
 * Takes what is queued now, then whatever arrives later: a host that found the socket
 * closed a moment before Pond bound it writes its file after the first pass. Returns a
 * function that stops watching.
 */
export async function watchQueuedSaves(
  folder: string,
  accept: AcceptQueuedSave,
): Promise<() => void> {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  let timer: ReturnType<typeof setTimeout> | null = null;
  const drain = () => {
    timer = null;
    void drainQueuedSaves(folder, accept).catch((cause: unknown) =>
      log.warn("[pond native] queued saves failed", cause),
    );
  };
  const watcher = watch(folder, () => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(drain, SETTLE_MS);
  });
  watcher.on("error", (cause) =>
    log.warn("[pond native] queued saves watcher failed", cause),
  );
  watcher.unref?.();
  await drainQueuedSaves(folder, accept);
  return () => {
    if (timer) clearTimeout(timer);
    watcher.close();
  };
}
