import type { DownloadFileProbe } from "@shared/downloader-contracts";
import { fileNameOf, MAX_FILE_BYTES, mimeOf } from "../lib/download-transfer";
import { browserUserAgent } from "./refresh/harvest-window/constants";

export { fileNameOf, MAX_FILE_BYTES } from "../lib/download-transfer";

export class FileTooLargeError extends Error {}

/** HTML is a page for the post path, never a file. */
function isPage(mime: string | null): boolean {
  return mime === "text/html" || mime === "application/xhtml+xml";
}

export function fileProbeOf(
  url: string,
  headers: Headers,
): DownloadFileProbe | null {
  const mimeType = mimeOf(headers);
  if (isPage(mimeType)) return null;
  const length = Number(headers.get("content-length"));
  return {
    kind: "file",
    url,
    site: new URL(url).hostname.replace(/^www\./, ""),
    name: fileNameOf(url, headers),
    mimeType,
    size: Number.isFinite(length) && length > 0 ? length : null,
    existingSaveId: null,
  };
}

function request(url: string, signal: AbortSignal): Promise<Response> {
  return fetch(url, {
    redirect: "follow",
    signal,
    headers: { "user-agent": browserUserAgent() },
  });
}

/** Reads only the headers; some servers refuse HEAD, so this is a GET with the body dropped. */
export async function probeFile(
  url: string,
  signal: AbortSignal,
): Promise<DownloadFileProbe | null> {
  const response = await request(url, signal);
  await response.body?.cancel();
  if (!response.ok) return null;
  return fileProbeOf(response.url || url, response.headers);
}

export interface RemoteFile {
  bytes: Buffer;
  filename: string;
  mimeType: string;
}

export async function fetchFile(
  url: string,
  signal: AbortSignal,
): Promise<RemoteFile> {
  const response = await request(url, signal);
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  if (Number(response.headers.get("content-length")) > MAX_FILE_BYTES) {
    await response.body?.cancel();
    throw new FileTooLargeError();
  }
  const chunks: Array<Uint8Array> = [];
  let total = 0;
  for await (const chunk of response.body ?? []) {
    total += chunk.byteLength;
    if (total > MAX_FILE_BYTES) throw new FileTooLargeError();
    chunks.push(chunk);
  }
  return {
    bytes: Buffer.concat(chunks),
    filename: fileNameOf(response.url || url, response.headers),
    mimeType: mimeOf(response.headers) ?? "application/octet-stream",
  };
}
