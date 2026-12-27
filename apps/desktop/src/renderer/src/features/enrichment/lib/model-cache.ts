import { MODEL_PIECE_BYTES } from "@shared/embedding-contracts";
import type { EmbeddingFilePiece } from "@shared/embedding-contracts";
import type { OnDeviceModel } from "@shared/on-device-models";

const MODEL_HOST = "huggingface.co";

/** transformers.js keeps model files under this Cache Storage name. */
export const TRANSFORMERS_CACHE = "transformers-cache";

/** Model files already live in Cache Storage, so the HTTP cache must not keep a second copy of each download. */
export function fetchModelFile(
  input: string | URL,
  init?: RequestInit,
): Promise<Response> {
  return fetch(input, { ...init, cache: "no-store" });
}

/** Model revisions and single files Pond still loads. */
export interface CurrentModels {
  models: ReadonlyArray<OnDeviceModel>;
  files: ReadonlyArray<string>;
}

/** Whether a cached Hugging Face file belongs to a model revision Pond still loads. Files from any other host are kept. */
export function isCurrentModelFile(
  url: string,
  current: CurrentModels,
): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return true;
  }
  if (parsed.hostname !== MODEL_HOST) return true;
  return (
    current.files.includes(url) ||
    current.models.some((model) =>
      parsed.pathname.startsWith(`/${model.id}/resolve/${model.revision}/`),
    )
  );
}

interface ModelCache {
  keys(): Promise<ReadonlyArray<Request>>;
  delete(request: Request): Promise<boolean>;
}

interface ModelCacheStorage<Cached extends ModelCache = ModelCache> {
  keys(): Promise<Array<string>>;
  open(name: string): Promise<Cached>;
}

/**
 * Deletes files of model revisions Pond no longer loads from the named caches.
 * Returns how many files were deleted.
 */
export async function pruneModelCaches(input: {
  storage: ModelCacheStorage;
  names: ReadonlyArray<string>;
  current: CurrentModels;
}): Promise<number> {
  const existing = new Set(await input.storage.keys());
  let deleted = 0;
  for (const name of input.names) {
    if (!existing.has(name)) continue;
    const cache = await input.storage.open(name);
    for (const request of await cache.keys()) {
      if (isCurrentModelFile(request.url, input.current)) continue;
      if (await cache.delete(request)) deleted += 1;
    }
  }
  return deleted;
}

interface ReadableModelCache extends ModelCache {
  match(request: Request): Promise<Response | undefined>;
}

/** Sends the file a piece at a time, so it is never whole in memory. Main says where each piece goes, because an earlier try or another window may have sent some. */
async function sendModelFile(
  cache: ReadableModelCache,
  request: Request,
  file: string,
  receive: (piece: EmbeddingFilePiece) => Promise<{ next: number | null }>,
): Promise<void> {
  let { next } = await receive({ file, offset: 0, bytes: new Uint8Array() });
  if (next === null) return;
  const cached = await (await cache.match(request))?.blob();
  while (next !== null) {
    const piece = cached?.slice(next, next + MODEL_PIECE_BYTES);
    if (!piece?.size) throw new Error(`${file} is cut short`);
    const bytes = new Uint8Array(await piece.arrayBuffer());
    ({ next } = await receive({ file, offset: next, bytes }));
  }
}

/**
 * Gives the main process the files of a model this browser downloaded when it still ran the model,
 * so nobody downloads them twice. Each copy here is deleted once main has verified its own. A copy
 * that can't be used stays, and main downloads that file.
 */
export async function handOverModelFiles(input: {
  storage: ModelCacheStorage<ReadableModelCache>;
  model: OnDeviceModel;
  receive: (piece: EmbeddingFilePiece) => Promise<{ next: number | null }>;
  failed: (file: string, cause: unknown) => void;
}): Promise<void> {
  if (!(await input.storage.keys()).includes(TRANSFORMERS_CACHE)) return;
  const { id, revision } = input.model;
  const folder = `https://${MODEL_HOST}/${id}/resolve/${revision}/`;
  const cache = await input.storage.open(TRANSFORMERS_CACHE);
  for (const request of await cache.keys()) {
    if (!request.url.startsWith(folder)) continue;
    const file = request.url.slice(folder.length);
    const send = () => sendModelFile(cache, request, file, input.receive);
    try {
      /** Main drops a damaged start another download left behind, so a second try sends the whole file. */
      await send().catch(send);
      await cache.delete(request);
    } catch (cause) {
      input.failed(file, cause);
    }
  }
}
