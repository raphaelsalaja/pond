import { normalise, SavePatchesSchema } from "@/features/saves/lib/reconcile";
import { bulkUpsertSaves, pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";

const hydrationVersions = new Map<string, number>();

export function invalidatePendingSaveHydration(
  ids: ReadonlyArray<string>,
): void {
  for (const id of ids) {
    hydrationVersions.set(id, (hydrationVersions.get(id) ?? 0) + 1);
  }
}

function versionsFor(ids: ReadonlyArray<string>): Map<string, number> {
  return new Map(ids.map((id) => [id, hydrationVersions.get(id) ?? 0]));
}

function versionIsCurrent(
  id: string,
  requestedVersions: ReadonlyMap<string, number>,
): boolean {
  return (hydrationVersions.get(id) ?? 0) === requestedVersions.get(id);
}

/** Saves read per request. The main process reads them in one go, and a long scroll can ask for thousands. */
export const READ_SIZE = 250;

/** Reads these Saves and returns the ones nothing newer replaced meanwhile. */
async function readSaves(ids: ReadonlyArray<string>): Promise<Array<Save>> {
  const requestedVersions = versionsFor(ids);
  const read: Array<Save> = [];
  for (let at = 0; at < ids.length; at += READ_SIZE) {
    const rows = SavePatchesSchema.parse(
      await window.pond.query("saves.getMany", {
        ids: ids.slice(at, at + READ_SIZE),
      }),
    );
    for (const row of rows) {
      const save = normalise(row);
      if (save) read.push(save);
    }
  }
  return read.filter((save) => versionIsCurrent(save.id, requestedVersions));
}

/** Loads the Saves the pool doesn't hold, and returns the ids it loaded. */
export async function ensureSaves(
  ids: ReadonlyArray<string>,
): Promise<ReadonlyArray<string>> {
  const missing: Array<string> = [];
  for (const id of ids) {
    if (!pool.get(id)) missing.push(id);
  }
  if (missing.length === 0) return [];
  const loaded = (await readSaves(missing)).filter(
    (save) => !pool.get(save.id),
  );
  if (loaded.length > 0) bulkUpsertSaves(loaded);
  return loaded.map((save) => save.id);
}

export async function reloadSaves(ids: ReadonlyArray<string>): Promise<void> {
  if (ids.length === 0) {
    return;
  }
  const loaded = await readSaves(ids);
  if (loaded.length > 0) bulkUpsertSaves(loaded);
}
