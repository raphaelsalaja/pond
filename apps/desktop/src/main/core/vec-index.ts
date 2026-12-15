import { existsSync } from "node:fs";
import { join } from "node:path";
import { arch, platform } from "node:process";
import type { NewSave } from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import type Database from "better-sqlite3";
import log from "electron-log/main.js";
import { load as loadSqliteVecExtension } from "sqlite-vec";
import { z } from "zod";
import {
  embeddingDimensions,
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../shared/embeddings";

const TEXT_VEC_TABLE = "save_text_vec";
const CLIP_VEC_TABLE = "save_clip_vec";
const DEFAULT_TEXT_DIM = embeddingDimensions();
const DEFAULT_CLIP_DIM = embeddingDimensions();

export type VecKind = "text" | "clip";

export const VEC_TABLES = {
  text: TEXT_VEC_TABLE,
  clip: CLIP_VEC_TABLE,
} satisfies Record<VecKind, string>;

const DimRowSchema = z.object({ dimensions: z.number() }).optional();
/** The `saves` column naming the model that made each kind's vector. */
const MODEL_COLUMNS = {
  text: "embedding_model",
  clip: "clip_model",
} satisfies Record<VecKind, string>;

/** Vectors from other models share the 768-d shape, so only the model says which space a row lives in. */
export type VecModels = Record<VecKind, string>;

function currentVecModels(): VecModels {
  return { text: textEmbeddingVersion(), clip: mediaEmbeddingVersion() };
}

const SaveIdRowsSchema = z.array(z.object({ save_id: z.string() }));
const VectorRowsSchema = z.array(
  z.object({ id: z.string(), embedding: z.string() }),
);
const NeighborRowsSchema = z.array(
  z.object({ id: z.string(), distance: z.number() }),
);
const VectorSchema = z.array(z.number());

export function toVecBlob(vector: ArrayLike<number>): Buffer {
  return Buffer.from(Float32Array.from(vector).buffer);
}

export function parseJsonVector(
  raw: JsonValue | undefined,
): Array<number> | null {
  const direct = VectorSchema.safeParse(raw);
  if (direct.success) return direct.data;
  const text = z.string().safeParse(raw);
  if (!text.success || !text.data) return null;
  try {
    const decoded = VectorSchema.safeParse(JSON.parse(text.data));
    return decoded.success ? decoded.data : null;
  } catch {
    return null;
  }
}

export function loadSqliteVec(db: Database.Database): boolean {
  const unpacked = unpackedExtensionPath();
  if (unpacked) {
    try {
      db.loadExtension(unpacked);
      return true;
    } catch (error) {
      log.warn("[pond vec] unpacked extension failed", {
        error: error instanceof Error ? error.message : "unknown error",
      });
    }
  }
  try {
    loadSqliteVecExtension(db);
    return true;
  } catch (error) {
    log.warn("[pond vec] sqlite-vec unavailable", {
      error: error instanceof Error ? error.message : "unknown error",
    });
    return false;
  }
}

function unpackedExtensionPath(): string | null {
  const resourcesPath = process.resourcesPath;
  if (!resourcesPath) return null;
  const ext =
    platform === "darwin" ? "dylib" : platform === "win32" ? "dll" : "so";
  const os = platform === "win32" ? "windows" : platform;
  const candidate = join(
    resourcesPath,
    "app.asar.unpacked",
    "node_modules",
    `sqlite-vec-${os}-${arch}`,
    `vec0.${ext}`,
  );
  return existsSync(candidate) ? candidate : null;
}

export function ensureVecTables(
  db: Database.Database,
  dims: { text: number; clip: number } = {
    text: DEFAULT_TEXT_DIM,
    clip: DEFAULT_CLIP_DIM,
  },
): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS vec_meta (
      kind TEXT PRIMARY KEY,
      dimensions INTEGER NOT NULL
    );
  `);
  ensureKind(db, "text", dims.text);
  ensureKind(db, "clip", dims.clip);
}

function ensureVecDim(
  db: Database.Database,
  kind: VecKind,
  dimensions: number,
): void {
  if (dimensions < 1) return;
  ensureKind(db, kind, dimensions);
}

function ensureKind(
  db: Database.Database,
  kind: VecKind,
  dimensions: number,
): void {
  const table = VEC_TABLES[kind];
  const row = DimRowSchema.parse(
    db.prepare("SELECT dimensions FROM vec_meta WHERE kind = ?").get(kind),
  );
  if (row?.dimensions !== dimensions) {
    db.exec(`DROP TABLE IF EXISTS ${table}`);
  }
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS ${table} USING vec0(
      save_id TEXT PRIMARY KEY,
      embedding FLOAT[${dimensions}]
    );
  `);
  db.prepare(
    `INSERT INTO vec_meta(kind, dimensions) VALUES (?, ?)
     ON CONFLICT(kind) DO UPDATE SET dimensions = excluded.dimensions`,
  ).run(kind, dimensions);
}

/** The vector size an index holds, or null before it exists. */
export function currentVecDim(
  db: Database.Database,
  kind: VecKind,
): number | null {
  const row = DimRowSchema.parse(
    db.prepare("SELECT dimensions FROM vec_meta WHERE kind = ?").get(kind),
  );
  return row?.dimensions ?? null;
}

export function upsertVec(
  db: Database.Database,
  kind: VecKind,
  saveId: string,
  vector: ArrayLike<number>,
): boolean {
  if (!saveId || vector.length < 1) return false;
  ensureVecDim(db, kind, vector.length);
  const table = VEC_TABLES[kind];
  const blob = toVecBlob(vector);
  deleteVec(db, kind, saveId);
  db.prepare(`INSERT INTO ${table}(save_id, embedding) VALUES (?, ?)`).run(
    saveId,
    blob,
  );
  return true;
}

function deleteVec(db: Database.Database, kind: VecKind, saveId: string): void {
  db.prepare(`DELETE FROM ${VEC_TABLES[kind]} WHERE save_id = ?`).run(saveId);
}

/** Indexes a freshly written vector only when the current model made it; any older row for the Save leaves. */
export function syncVec(
  db: Database.Database,
  kind: VecKind,
  saveId: string,
  vector: ArrayLike<number> | null,
  model: string | null | undefined,
  models: VecModels = currentVecModels(),
): boolean {
  if (vector && model === models[kind]) {
    return upsertVec(db, kind, saveId, vector);
  }
  deleteVec(db, kind, saveId);
  return false;
}

/**
 * Brings the index in step with a Save write that carries vectors, such as applying an edit to
 * its file or undoing one. An index failure is logged, never thrown, so it can't undo the write.
 */
export function syncWrittenVectors(
  db: Database.Database,
  saveId: string,
  values: Pick<
    Partial<NewSave>,
    "embedding" | "embeddingModel" | "clipEmbedding" | "clipModel"
  >,
): void {
  try {
    if (values.embedding !== undefined) {
      syncVec(db, "text", saveId, values.embedding, values.embeddingModel);
    }
    if (values.clipEmbedding !== undefined) {
      syncVec(db, "clip", saveId, values.clipEmbedding, values.clipModel);
    }
  } catch (error) {
    log.warn("[pond vec] syncing written vectors failed", {
      error: error instanceof Error ? error.message : "unknown error",
    });
  }
}

/** Drops vec rows whose Save is gone, has no vector, or was embedded by another model; those Saves wait for re-embedding. */
export function pruneStaleVecRows(
  db: Database.Database,
  models: VecModels = currentVecModels(),
): number {
  let removed = 0;
  for (const kind of ["text", "clip"] as const) {
    const vectorColumn = kind === "text" ? "embedding" : "clip_embedding";
    const stale = SaveIdRowsSchema.parse(
      db
        .prepare(
          `SELECT v.save_id FROM ${VEC_TABLES[kind]} v
           LEFT JOIN saves s ON s.id = v.save_id
           WHERE s.id IS NULL
              OR s.${vectorColumn} IS NULL
              OR s.${MODEL_COLUMNS[kind]} IS NOT ?`,
        )
        .all(models[kind]),
    );
    if (stale.length === 0) continue;
    const remove = db.prepare(
      `DELETE FROM ${VEC_TABLES[kind]} WHERE save_id = ?`,
    );
    db.transaction(() => {
      for (const row of stale) remove.run(row.save_id);
    })();
    removed += stale.length;
  }
  return removed;
}

export function knnVec(
  db: Database.Database,
  kind: VecKind,
  vector: ArrayLike<number>,
  k: number,
): Array<{ id: string; distance: number }> {
  try {
    const dimensions = currentVecDim(db, kind);
    if (!dimensions || vector.length !== dimensions || k < 1) return [];
    const table = VEC_TABLES[kind];
    return NeighborRowsSchema.parse(
      db
        .prepare(
          `SELECT save_id AS id, distance FROM ${table} WHERE embedding MATCH ? AND k = ?`,
        )
        .all(toVecBlob(vector), k),
    );
  } catch (error) {
    log.warn("[pond vec] knn failed", {
      kind,
      error: error instanceof Error ? error.message : "unknown error",
    });
    return [];
  }
}

const BACKFILL_BATCH = 200;

export function backfillVecBatch(
  db: Database.Database,
  models: VecModels = currentVecModels(),
) {
  const textDim = currentVecDim(db, "text") ?? DEFAULT_TEXT_DIM;
  const clipDim = currentVecDim(db, "clip") ?? DEFAULT_CLIP_DIM;
  const textRows = VectorRowsSchema.parse(
    db
      .prepare(
        `SELECT id, embedding FROM saves
       WHERE embedding IS NOT NULL
         AND embedding_model = ?
         AND id NOT IN (SELECT save_id FROM ${TEXT_VEC_TABLE})
       LIMIT ?`,
      )
      .all(models.text, BACKFILL_BATCH),
  );
  const clipRows = VectorRowsSchema.parse(
    db
      .prepare(
        `SELECT id, clip_embedding AS embedding FROM saves
       WHERE clip_embedding IS NOT NULL
         AND clip_model = ?
         AND id NOT IN (SELECT save_id FROM ${CLIP_VEC_TABLE})
       LIMIT ?`,
      )
      .all(models.clip, BACKFILL_BATCH),
  );

  let processed = 0;
  for (const row of textRows) {
    const vector = parseJsonVector(row.embedding);
    if (
      vector &&
      vector.length === textDim &&
      upsertVec(db, "text", row.id, vector)
    ) {
      processed += 1;
    }
  }
  for (const row of clipRows) {
    const vector = parseJsonVector(row.embedding);
    if (
      vector &&
      vector.length === clipDim &&
      upsertVec(db, "clip", row.id, vector)
    ) {
      processed += 1;
    }
  }
  return {
    processed,
    hasMore:
      textRows.length === BACKFILL_BATCH || clipRows.length === BACKFILL_BATCH,
  };
}

export function ensureVecDeleteTrigger(db: Database.Database): void {
  db.exec(`
    DROP TRIGGER IF EXISTS saves_vec_ad;
    CREATE TRIGGER saves_vec_ad AFTER DELETE ON saves BEGIN
      DELETE FROM ${TEXT_VEC_TABLE} WHERE save_id = old.id;
      DELETE FROM ${CLIP_VEC_TABLE} WHERE save_id = old.id;
    END;
  `);
}
