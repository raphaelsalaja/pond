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
  },
) => Promise<Response>;

/** A request that fails to connect or takes too long reads as `unreachable`. */
export async function remoteRequest(
  fetcher: RemoteFetch,
  url: string,
  init: Parameters<RemoteFetch>[1] = {},
  timeoutMs = 30_000,
): Promise<Response> {
  try {
    return await fetcher(url, {
      ...init,
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new RemoteFolderError("unreachable");
  }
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

/** A name safe to give a file on disk, keeping its extension. */
export function safeFileName(name: string, fallback: string): string {
  const cleaned = name
    .replaceAll(/[/\\:*?"<>|\p{Cc}]/gu, "_")
    .replace(/^\.+/, "")
    .trim()
    .slice(-180);
  return cleaned || fallback;
}
