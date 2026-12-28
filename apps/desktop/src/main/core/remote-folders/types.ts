import type { RemoteFolderProblem } from "@shared/remote-folder-link";
import type { z } from "zod";

export type { RemoteFolderProblem };

export class RemoteFolderError extends Error {
  constructor(readonly problem: RemoteFolderProblem) {
    super(`Remote folder: ${problem}`);
    this.name = "RemoteFolderError";
  }
}

export interface RemoteDownload {
  url: string;
  /** The hosts the file may come from, the first address and any it redirects to. */
  hosts: RegExp;
  headers?: Record<string, string>;
  /** The file's name, when only the download address says it. */
  name?: string;
}

export interface RemoteItem {
  id: string;
  /** Changes when the file's contents do. */
  version: string;
  name: string;
  /** Asked for right before downloading, because the addresses expire within minutes. */
  download(): Promise<RemoteDownload>;
}

export interface RemoteFolderClient {
  /** The album's or folder's name, read cheaply to check a link before it is added. */
  describe(): Promise<{ name: string | null }>;
  list(): Promise<{ name: string | null; items: Array<RemoteItem> }>;
}

export type RemoteFetch = (
  url: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
    redirect?: "follow" | "manual";
  },
) => Promise<Response>;

export interface RemoteRequestOptions {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  /** Ends the request early, on top of the time limit. */
  signal?: AbortSignal;
  /** No limit on the whole request when null: the caller ends it through `signal`. */
  timeoutMs?: number | null;
}

const REQUEST_TIMEOUT_MS = 30_000;
const MAX_REDIRECTS = 5;

/**
 * A request to one of `hosts` over https. A redirect is followed only to
 * another of them, so a service can't send Pond, or a sign-in, somewhere else.
 * Failing to connect, taking too long and leaving `hosts` all read as `unreachable`.
 */
export async function remoteRequest(
  fetcher: RemoteFetch,
  url: string,
  hosts: RegExp,
  options: RemoteRequestOptions = {},
): Promise<Response> {
  const { signal, timeoutMs = REQUEST_TIMEOUT_MS, ...init } = options;
  const limits: Array<AbortSignal> = [];
  if (signal) limits.push(signal);
  if (timeoutMs !== null) limits.push(AbortSignal.timeout(timeoutMs));
  let next = url;
  let headers = init.headers;
  let method = init.method;
  let body = init.body;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    if (!URL.canParse(next)) break;
    const target = new URL(next);
    if (target.protocol !== "https:" || !hosts.test(target.hostname)) break;
    let response: Response;
    try {
      const init: Parameters<RemoteFetch>[1] = { redirect: "manual" };
      if (method) init.method = method;
      if (headers) init.headers = headers;
      if (body !== undefined) init.body = body;
      if (limits.length > 0) init.signal = AbortSignal.any(limits);
      response = await fetcher(next, init);
    } catch {
      break;
    }
    const location = response.headers.get("location");
    const redirected = [301, 302, 303, 307, 308].includes(response.status);
    if (!redirected || !location) return response;
    await response.body?.cancel().catch(() => {});
    if (!URL.canParse(location, next)) break;
    const moved = new URL(location, next);
    /** As a browser does: another site never gets the sign-in, and 303 turns into a plain read. */
    if (moved.origin !== target.origin) headers = undefined;
    if (response.status === 303) {
      method = undefined;
      body = undefined;
    }
    next = moved.href;
  }
  throw new RemoteFolderError("unreachable");
}

/** The answer's JSON read as `schema`, or `unreadable` when it is anything else. */
export async function remoteParse<Schema extends z.ZodType>(
  response: Response,
  schema: Schema,
): Promise<z.output<Schema>> {
  try {
    return schema.parse(await response.json());
  } catch {
    throw new RemoteFolderError("unreadable");
  }
}

/** Most file systems take 255 bytes for a name; this leaves room for what an import adds to it. */
const MAX_NAME_BYTES = 200;

/** A name safe to give a file on disk, keeping its extension. */
export function safeFileName(name: string, fallback: string): string {
  const cleaned = name
    .replaceAll(/[/\\:*?"<>|\p{Cc}]/gu, "_")
    .replace(/^\.+/, "")
    .trim();
  /** Cut from the front by bytes, whole characters only, so the extension stays. */
  const characters = Array.from(
    new Intl.Segmenter().segment(cleaned),
    (part) => part.segment,
  );
  const kept: Array<string> = [];
  let bytes = 0;
  for (const character of characters.toReversed()) {
    bytes += Buffer.byteLength(character);
    if (bytes > MAX_NAME_BYTES) break;
    kept.push(character);
  }
  return kept.toReversed().join("").replace(/^\.+/, "").trim() || fallback;
}
