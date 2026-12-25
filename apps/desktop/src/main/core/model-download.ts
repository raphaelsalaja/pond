import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, rename, rm, stat } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname } from "node:path";
import type { OnDeviceModel } from "../../shared/on-device-models";
import type { MediaFetcher } from "../lib/download-transfer";

export interface PinnedModelFile {
  file: string;
  size: number;
  sha256: string;
}

export function modelFileUrl(model: OnDeviceModel, file: string): string {
  return `https://huggingface.co/${model.id}/resolve/${model.revision}/${file}`;
}

/** A stable partial name, so a later process can resume what an earlier one downloaded. */
export function partialModelFilePath(path: string): string {
  return `${path}.partial`;
}

async function sha256File(path: string): Promise<string> {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(path);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve());
    stream.on("error", reject);
  });
  return hash.digest("hex");
}

/** The cheap size check runs first: hashing 174 MB only happens when the size already matches. */
export async function modelFileIntact(
  path: string,
  expected: PinnedModelFile,
): Promise<boolean> {
  const info = await stat(path).catch(() => null);
  if (!info || info.size !== expected.size) return false;
  return (await sha256File(path)) === expected.sha256;
}

async function writeAll(handle: FileHandle, chunk: Uint8Array): Promise<void> {
  let offset = 0;
  while (offset < chunk.byteLength) {
    const { bytesWritten } = await handle.write(chunk, offset);
    offset += bytesWritten;
  }
}

/**
 * Streams the body into the partial file. When the stream breaks midway the
 * bytes already written stay on disk, so the next attempt resumes after them.
 */
async function streamBody(
  body: ReadableStream<Uint8Array>,
  partial: string,
  append: boolean,
): Promise<void> {
  const handle = await open(partial, append ? "a" : "w");
  try {
    const reader = body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      await writeAll(handle, value);
    }
  } finally {
    await handle.close().catch(() => {});
  }
}

function contentRange(
  value: string | null,
): { start: number; total: number } | null {
  const match = /^bytes (\d+)-\d+\/(\d+)$/.exec(value ?? "");
  if (!match) return null;
  return { start: Number(match[1]), total: Number(match[2]) };
}

/**
 * Makes `path` hold exactly the pinned bytes: keeps an intact file, otherwise
 * removes it and downloads, resuming a `.partial` another attempt left behind.
 * Resolves to the byte offset it resumed from (0 for a fresh download, null
 * when the file was already intact).
 */
export async function ensureModelFile(
  url: string,
  path: string,
  expected: PinnedModelFile,
  fetcher: MediaFetcher = fetch,
): Promise<number | null> {
  const offset = await bytesHeld(path, expected);
  if (offset === null) return null;
  const partial = partialModelFilePath(path);
  let resumedFrom = offset;

  if (offset < expected.size) {
    const response = await fetcher(url, {
      headers: offset > 0 ? { range: `bytes=${offset}-` } : {},
    });
    let append = offset > 0;
    if (response.status === 206) {
      const range = contentRange(response.headers.get("content-range"));
      if (!range || range.start !== offset || range.total !== expected.size) {
        /** The server answered a range it invented; those bytes cannot continue what is on disk. */
        await rm(partial, { force: true });
        throw new Error(
          `[embedding-gemma] unexpected content-range for ${expected.file}: ${response.headers.get("content-range") ?? "none"}`,
        );
      }
    } else if (response.status === 200) {
      /** The server ignored the range, so the body starts at byte zero and so must the file. */
      append = false;
      resumedFrom = 0;
    } else {
      await response.body?.cancel().catch(() => {});
      throw new Error(
        `[embedding-gemma] download of ${expected.file} failed with status ${response.status}`,
      );
    }
    if (!response.body) {
      throw new Error(
        `[embedding-gemma] download of ${expected.file} had no body`,
      );
    }
    await mkdir(dirname(path), { recursive: true });
    await streamBody(response.body, partial, append);
  }

  await keepVerifiedPartial(path, expected);
  return resumedFrom;
}

/** How much of the file the partial has, or null when `path` already holds the pinned bytes. Deletes whatever is no use. */
async function bytesHeld(
  path: string,
  expected: PinnedModelFile,
): Promise<number | null> {
  const partial = partialModelFilePath(path);
  if (await modelFileIntact(path, expected)) {
    await rm(partial, { force: true });
    return null;
  }
  await rm(path, { force: true });
  const size = (await stat(partial).catch(() => null))?.size ?? 0;
  if (size <= expected.size) return size;
  /** A partial past the pinned end can only come from a corrupt write, so resuming it would never verify. */
  await rm(partial, { force: true });
  return 0;
}

async function keepVerifiedPartial(
  path: string,
  expected: PinnedModelFile,
): Promise<void> {
  const partial = partialModelFilePath(path);
  if (!(await modelFileIntact(partial, expected))) {
    /** Keeping a partial that can never verify would waste every later attempt's bandwidth. */
    await rm(partial, { force: true });
    throw new Error(
      `[embedding-gemma] ${expected.file} does not match the pinned hash`,
    );
  }
  await mkdir(dirname(path), { recursive: true });
  await rename(partial, path);
}

/**
 * Adds bytes from another copy of the file to the same partial a download would fill, so either can
 * go on where the other stopped. Bytes for any other place are ignored. Resolves to the place it
 * needs next, or null once `path` holds the pinned bytes.
 */
export async function receiveModelFile(
  path: string,
  expected: PinnedModelFile,
  offset: number,
  bytes: Uint8Array,
): Promise<number | null> {
  const held = await bytesHeld(path, expected);
  if (held === null) return null;
  let size = held;
  if (offset === size && bytes.byteLength > 0) {
    await mkdir(dirname(path), { recursive: true });
    const handle = await open(partialModelFilePath(path), "a");
    try {
      await writeAll(handle, bytes);
    } finally {
      await handle.close();
    }
    size += bytes.byteLength;
  }
  if (size < expected.size) return size;
  await keepVerifiedPartial(path, expected);
  return null;
}
