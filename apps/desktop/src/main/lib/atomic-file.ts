import { link, mkdir, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ulid } from "ulid";

/**
 * Replaces a file in one step, so another app or a crash never sees half of
 * it. The temp file is hidden and named by `prefix`, so a watcher can skip it.
 */
export async function replaceFile(
  target: string,
  data: string | Uint8Array,
  prefix: string,
): Promise<void> {
  const temp = join(dirname(target), `.${prefix}-${ulid()}.tmp`);
  try {
    await writeFile(temp, data);
    await rename(temp, target);
  } finally {
    await rm(temp, { force: true });
  }
}

/**
 * Creates a file only if nothing is at its path, so a new record never
 * replaces one another process wrote meanwhile. False when the path is taken.
 */
export async function createFile(
  target: string,
  data: string | Uint8Array,
  prefix: string,
): Promise<boolean> {
  await mkdir(dirname(target), { recursive: true });
  const temp = join(dirname(target), `.${prefix}-${ulid()}.tmp`);
  try {
    await writeFile(temp, data);
    await link(temp, target);
    return true;
  } catch (cause) {
    if (cause instanceof Error && "code" in cause && cause.code === "EEXIST") {
      return false;
    }
    throw cause;
  } finally {
    await rm(temp, { force: true });
  }
}

/** Runs writes for one key one at a time, in the order they were asked for. */
export function createSerialQueue(): <T>(
  key: string,
  run: () => Promise<T>,
) => Promise<T> {
  const queues = new Map<string, Promise<unknown>>();
  return <T>(key: string, run: () => Promise<T>): Promise<T> => {
    const previous = queues.get(key) ?? Promise.resolve();
    const next = previous.then(run, run);
    const settled = next.then(
      () => undefined,
      () => undefined,
    );
    queues.set(key, settled);
    void settled.then(() => {
      if (queues.get(key) === settled) queues.delete(key);
    });
    return next;
  };
}
