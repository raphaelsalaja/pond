/**
 * Saves another device asked this computer to make. A phone has no capture pipeline, so it
 * puts a request in the synced Library under `requests/<id>/`, and the next computer to sync
 * makes the Save, then removes the request. PROTOCOL.md "Requests" describes the folder.
 */
import { access, readdir, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import log from "electron-log/main.js";
import { z } from "zod";

export const REQUESTS_DIR = "requests";
const REQUEST_FILE = "request.json";

const RequestSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("link"),
    url: z.string().url(),
    createdAt: z.string(),
    deviceName: z.string().optional(),
  }),
  z.object({
    kind: z.literal("files"),
    /** Names inside the request folder, in the order the Save shows them. */
    files: z.array(z.string().min(1)).min(1),
    createdAt: z.string(),
    deviceName: z.string().optional(),
  }),
]);

export type SaveRequest = z.infer<typeof RequestSchema>;

export interface RequestHandlers {
  /** Captures a link the way the browser extension does. */
  saveLink(url: string): Promise<void>;
  /** Imports files the way dropping them on Pond does. `id` is the request's, so the Save can be found again. */
  saveFiles(paths: Array<string>, savedAt: Date, id: string): Promise<void>;
}

/** A file name the request may use: no folders, nothing hidden. */
function isPlainName(name: string): boolean {
  return !name.startsWith(".") && !/[/\\\0]/.test(name) && name !== "..";
}

async function readRequest(
  folder: string,
): Promise<SaveRequest | "pending" | "invalid"> {
  let text: string;
  try {
    text = await readFile(join(folder, REQUEST_FILE), "utf8");
  } catch {
    /** The files can arrive before `request.json`, which the phone writes last. */
    return "pending";
  }
  try {
    const parsed = RequestSchema.safeParse(JSON.parse(text));
    if (!parsed.success) return "invalid";
    if (parsed.data.kind === "files" && !parsed.data.files.every(isPlainName)) {
      return "invalid";
    }
    return parsed.data;
  } catch {
    return "invalid";
  }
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
