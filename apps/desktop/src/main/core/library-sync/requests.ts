/**
 * Saves another device asked this computer to make. A phone has no capture pipeline, so it
 * puts a request in the synced Library under `requests/<id>/`, and the next computer to sync
 * makes the Save, then removes the request. PROTOCOL.md "Requests" describes the folder.
 */
import { access, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import log from "electron-log/main.js";
import { REQUESTS_DIR, isPlainName, readRequest } from "./request-format";
export { REQUESTS_DIR } from "./request-format";
export type { SaveRequest } from "./request-format";

export interface RequestHandlers {
  /** Captures a link the way the browser extension does. */
  saveLink(url: string): Promise<void>;
  /** Imports files the way dropping them on Pond does. `id` is the request's, so the Save can be found again. */
  saveFiles(
    paths: Array<string>,
    savedAt: Date,
    id: string,
    deviceName?: string,
  ): Promise<void>;
}

/**
 * Makes a Save for every complete request and returns how many it made. Each done request is
 * deleted so the deletion syncs back. One that fails stays for the next sync; one that can never
 * work is deleted and logged.
 */
export function processRequests(
  root: string,
  handlers: RequestHandlers,
): Promise<number> {
  /** Sync and the Library watcher can both ask at once: the second waits, then finds nothing left. */
  const previous = running.get(root) ?? Promise.resolve(0);
  const next = previous
    .catch(() => 0)
    .then(() => processRequestsNow(root, handlers));
  running.set(root, next);
  void next.finally(() => {
    if (running.get(root) === next) running.delete(root);
  });
  return next;
}

const running = new Map<string, Promise<number>>();

async function processRequestsNow(
  root: string,
  handlers: RequestHandlers,
): Promise<number> {
  let names: Array<string>;
  try {
    names = await readdir(join(root, REQUESTS_DIR));
  } catch {
    return 0;
  }
  let made = 0;
  for (const name of names.sort((a, b) => a.localeCompare(b))) {
    if (!isPlainName(name)) continue;
    const folder = join(root, REQUESTS_DIR, name);
    const request = await readRequest(folder);
    if (request === "pending") continue;
    if (request !== "invalid" && request.kind === "files") {
      const arrived = await Promise.all(
        request.files.map((file) =>
          access(join(folder, file)).then(
            () => true,
            () => false,
          ),
        ),
      );
      if (!arrived.every(Boolean)) continue;
    }
    if (request === "invalid") {
      log.warn("[pond sync] dropped a request Pond can't read", { name });
      await rm(folder, { recursive: true, force: true });
      continue;
    }
    try {
      if (request.kind === "link") {
        await handlers.saveLink(request.url);
      } else {
        const savedAt = new Date(request.createdAt);
        await handlers.saveFiles(
          request.files.map((file) => join(folder, file)),
          Number.isNaN(savedAt.getTime()) ? new Date() : savedAt,
          name,
          request.deviceName,
        );
      }
    } catch (cause) {
      log.warn("[pond sync] couldn't make a Save from a request", {
        name,
        cause,
      });
      continue;
    }
    await rm(folder, { recursive: true, force: true });
    made += 1;
  }
  return made;
}
