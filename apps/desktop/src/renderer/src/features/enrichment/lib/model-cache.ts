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

interface ModelCacheStorage {
  keys(): Promise<Array<string>>;
  open(name: string): Promise<{
    keys(): Promise<ReadonlyArray<Request>>;
    delete(request: Request): Promise<boolean>;
  }>;
}

/**
 * Deletes files of model revisions Pond no longer loads from the named caches.
 * @returns How many files were deleted.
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
