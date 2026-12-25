import { readdir, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import log from "electron-log/main.js";
import type { OnDeviceModel } from "../../shared/on-device-models";
import { withFileLock } from "./file-lock";
import { ensureModelFile, modelFileUrl } from "./model-download";
import type { PinnedModelFile } from "./model-download";

/**
 * transformers.js caches downloads beside its own package, which in a packaged
 * build is inside app.asar (read-only, replaced by updates) on every platform,
 * so downloaded models live in user data instead.
 */
export function modelCacheDir(userData: string): string {
  return join(userData, "models");
}

export function modelRevisionCacheDir(
  cacheDir: string,
  model: OnDeviceModel,
): string {
  return join(cacheDir, ...model.id.split("/"), model.revision);
}

export function modelCacheLockPath(
  cacheDir: string,
  model: OnDeviceModel,
): string {
  return join(
    cacheDir,
    `${model.id.replaceAll("/", "-")}-${model.revision}.lock`,
  );
}

const TEMPORARY_MODEL_FILE = /\.tmp\.[^.]+\.[^.]+$/;
const MODEL_CACHE_LOCK_WAIT_MS = 5 * 60_000;
const MODEL_CACHE_LOCK_HEARTBEAT_MS = 5000;

export async function temporaryModelFiles(
  cacheDir: string,
  model: OnDeviceModel,
): Promise<Array<string>> {
  const files: Array<string> = [];
  async function visit(dir: string): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(
      () => null,
    );
    if (!entries) return;
    for (const entry of entries) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        await visit(path);
      } else if (entry.isFile() && TEMPORARY_MODEL_FILE.test(entry.name)) {
        files.push(path);
      }
    }
  }
  await visit(modelRevisionCacheDir(cacheDir, model));
  return files;
}

export async function pruneTemporaryModelFiles(
  cacheDir: string,
  model: OnDeviceModel,
): Promise<number> {
  let removed = 0;
  for (const path of await temporaryModelFiles(cacheDir, model)) {
    const removedFile = await rm(path, { force: true })
      .then(() => true)
      .catch(() => false);
    if (removedFile) removed += 1;
  }
  return removed;
}

/** Trusts sizes, because hashing the weights here would tax every load. A file that is wrong but the right size is repaired once the model fails to open. */
export async function modelFilesComplete(
  cacheDir: string,
  model: OnDeviceModel,
  files: ReadonlyArray<PinnedModelFile>,
): Promise<boolean> {
  const root = modelRevisionCacheDir(cacheDir, model);
  const found = await Promise.all(
    files.map(({ file }) => stat(join(root, file)).catch(() => null)),
  );
  return files.every(({ size }, index) => found[index]?.size === size);
}

export async function withModelCacheLock<T>(
  cacheDir: string,
  model: OnDeviceModel,
  run: () => Promise<T>,
): Promise<T> {
  const held = await withFileLock(modelCacheLockPath(cacheDir, model), run, {
    waitMs: MODEL_CACHE_LOCK_WAIT_MS,
    heartbeatMs: MODEL_CACHE_LOCK_HEARTBEAT_MS,
  });
  if (!held.locked) {
    throw new Error(
      `[models] timed out waiting for another Pond process to load ${model.id}`,
    );
  }
  return held.value;
}

export async function ensureModelFiles(
  cacheDir: string,
  model: OnDeviceModel,
  files: ReadonlyArray<PinnedModelFile>,
): Promise<void> {
  const root = modelRevisionCacheDir(cacheDir, model);
  for (const spec of files) {
    const resumed = await ensureModelFile(
      modelFileUrl(model, spec.file),
      join(root, spec.file),
      spec,
    );
    if (resumed !== null && resumed > 0) {
      log.info("[models] resumed model download", {
        model: model.id,
        file: spec.file,
        resumedFrom: resumed,
      });
    }
  }
}
