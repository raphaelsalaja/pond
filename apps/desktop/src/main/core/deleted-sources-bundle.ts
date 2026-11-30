import { readdirSync } from "node:fs";
import { join } from "node:path";
import log from "electron-log/main.js";
import { z } from "zod";
import type { Db } from "../database/client";
import { readOrCreateDeviceId } from "../lib/device-id";
import { readBundleJson, writeBundleJson } from "../lib/library-config";
import { appDataRoot } from "../paths";

const DIRECTORY = "deleted-sources";

/** `incomplete` appears only when true, so a file from before the flag reads as complete tombstones. */
const KeySchema = z.object({
  source: z.string().min(1),
  sourceId: z.string().min(1),
  incomplete: z.literal(true).optional(),
});

type DeletedSourceKey = z.infer<typeof KeySchema>;

const IndexedKeySchema = z.object({
  source: z.string().min(1),
  sourceId: z.string().min(1),
  incomplete: z.number().transform((value) => value !== 0),
});

const StoredSchema = z.array(z.unknown()).catch([]);

export function deletedSourcesDir(root: string): string {
  return join(root, DIRECTORY);
}

export interface DeletedSourcesMerge {
  /** Tombstones another computer, or an earlier index, recorded that this index lacked. */
  imported: number;
  /** Tombstones this index held that its own file lacked. */
  exported: number;
}

/**
 * `deleted_source_ids` lives in the per-computer index, so the Library keeps a copy that every computer and every rebuilt index merges in.
 * A key seen as complete anywhere stays complete, matching how a later deletion settles it in the index.
 * Each computer writes only `deleted-sources/<device id>.json`, so two computers syncing one Library never overwrite each other's file.
 * A file holds every tombstone its writer's index knew, so any one surviving file restores the rest.
 */
export function mergeDeletedSources(input: {
  db: Db;
  root: string;
  deviceId: string;
}): DeletedSourcesMerge {
  const directory = deletedSourcesDir(input.root);
  const ownName = `${input.deviceId}.json`;
  const files = listTombstoneFiles(directory).map((name) => ({
    name,
    keys: readTombstones(join(directory, name)),
  }));
  const raw = input.db.$raw;
  const insert = raw.prepare(
    `INSERT INTO deleted_source_ids (source, source_id, incomplete) VALUES (?, ?, ?)
     ON CONFLICT (source, source_id) DO UPDATE SET incomplete = 0
     WHERE deleted_source_ids.incomplete = 1 AND excluded.incomplete = 0`,
  );
  const own = new Set<string>();
  let imported = 0;
  raw.transaction(() => {
    for (const file of files) {
      for (const key of file.keys) {
        imported += insert.run(
          key.source,
          key.sourceId,
          key.incomplete ? 1 : 0,
        ).changes;
        if (file.name === ownName) own.add(keyOf(key));
      }
    }
  })();
  const indexed = z
    .array(IndexedKeySchema)
    .parse(
      raw
        .prepare(
          "SELECT source, source_id AS sourceId, incomplete FROM deleted_source_ids ORDER BY source, source_id",
        )
        .all(),
    )
    .map((key): DeletedSourceKey =>
      key.incomplete
        ? { source: key.source, sourceId: key.sourceId, incomplete: true }
        : { source: key.source, sourceId: key.sourceId },
    );
  const exported = indexed.filter((key) => !own.has(keyOf(key))).length;
  if (exported > 0) writeBundleJson(join(directory, ownName), indexed);
  return { imported, exported };
}

/** Best effort: a failed merge leaves the index as it was, and the next one catches up. */
export function syncDeletedSources(db: Db, root: string): void {
  try {
    const merged = mergeDeletedSources({
      db,
      root,
      deviceId: readOrCreateDeviceId(appDataRoot()),
    });
    if (merged.imported > 0 || merged.exported > 0) {
      log.info("[pond deleted-sources] merged", merged);
    }
  } catch (error) {
    log.warn("[pond deleted-sources] merge failed", error);
  }
}

function listTombstoneFiles(directory: string): Array<string> {
  try {
    return readdirSync(directory).filter(
      (name) => name.endsWith(".json") && !name.startsWith("."),
    );
  } catch (error) {
    if (z.object({ code: z.literal("ENOENT") }).safeParse(error).success) {
      return [];
    }
    throw error;
  }
}

function readTombstones(file: string): Array<DeletedSourceKey> {
  const stored = readBundleJson(file);
  if (!stored) return [];
  return StoredSchema.parse(stored.data).flatMap((item) => {
    const parsed = KeySchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

/** The flag is part of the key, so a tombstone that became complete rewrites this computer's file. */
function keyOf(key: DeletedSourceKey): string {
  return `${key.source}\u0000${key.sourceId}\u0000${key.incomplete ? 1 : 0}`;
}
