import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { TestContext } from "vitest";
import { embeddingDimensions } from "../../shared/embeddings";
import {
  backfillVecBatch,
  ensureVecTables,
  knnVec,
  loadSqliteVec,
  parseJsonVector,
  pruneStaleVecRows,
  syncVec,
  toVecBlob,
  upsertVec,
} from "./vec-index";

/**
 * better-sqlite3 is built for Electron's ABI, so plain Node usually cannot load it.
 * That skips these tests visibly; Electron, or POND_REQUIRE_NATIVE=1, makes it a failure.
 */
const nativeRequired =
  Boolean(process.versions.electron) || process.env.POND_REQUIRE_NATIVE === "1";

function openMemoryDb(context: TestContext) {
  try {
    return new Database(":memory:");
  } catch (error) {
    if (nativeRequired) throw error;
    context.skip(
      "better-sqlite3 cannot load under plain Node (set POND_REQUIRE_NATIVE=1 to require it)",
    );
    throw error;
  }
}

const MODELS = { text: "gemma:document", clip: "gemma:media" };
const OLD_TEXT_MODEL = "sentence-transformers/all-mpnet-base-v2";
const OLD_CLIP_MODEL = "google/siglip2-base-patch16-224";

function createSaves(db: Database.Database) {
  db.exec(`
    CREATE TABLE saves (
      id TEXT PRIMARY KEY,
      embedding TEXT,
      embedding_model TEXT,
      clip_embedding TEXT,
      clip_model TEXT
    );
  `);
}

function insertSave(
  db: Database.Database,
  id: string,
  vectors: {
    text?: Array<number>;
    textModel?: string;
    clip?: Array<number>;
    clipModel?: string;
  },
) {
  db.prepare(
    `INSERT INTO saves(id, embedding, embedding_model, clip_embedding, clip_model)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    id,
    vectors.text ? JSON.stringify(vectors.text) : null,
    vectors.textModel ?? null,
    vectors.clip ? JSON.stringify(vectors.clip) : null,
    vectors.clipModel ?? null,
  );
}

function unit(index: number): Array<number> {
  return Array.from({ length: embeddingDimensions() }, (_, at) =>
    at === index ? 1 : 0,
  );
}

describe("vec-index packing", () => {
  it("serializes floats as a 4-byte-per-dim blob", () => {
    const blob = toVecBlob([1, 0, 0, 0]);
    expect(blob.length).toBe(16);
    expect(new Float32Array(blob.buffer, blob.byteOffset, 4)[0]).toBe(1);
  });

  it("parses JSON arrays and rejects mixed payloads", () => {
    expect(parseJsonVector("[0.1,0.2]")).toEqual([0.1, 0.2]);
    expect(parseJsonVector([0.1, 0.2])).toEqual([0.1, 0.2]);
    expect(parseJsonVector("[")).toBeNull();
    expect(parseJsonVector(["x"])).toBeNull();
  });
});

describe("vec-index knn", () => {
  it("ranks the nearest neighbor in sqlite-vec", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    ensureVecTables(db, { text: 4, clip: 4 });
    upsertVec(db, "text", "near", [1, 0, 0, 0]);
    upsertVec(db, "text", "far", [0, 1, 0, 0]);
    const hits = knnVec(db, "text", [1, 0, 0, 0], 2);
    expect(hits[0]?.id).toBe("near");
    expect(hits[0]?.distance).toBe(0);
    expect(knnVec(db, "text", [1, 0, 0], 2)).toEqual([]);
    expect(knnVec(db, "text", [1, 0, 0, 0, 0], 2)).toEqual([]);
    db.close();
  });

  it("backfills JSON embeddings into vec0", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    createSaves(db);
    insertSave(db, "cat", { text: [1, 0, 0, 0], textModel: MODELS.text });
    ensureVecTables(db, { text: 4, clip: 4 });
    const result = backfillVecBatch(db, MODELS);
    expect(result.processed).toBe(1);
    expect(knnVec(db, "text", [1, 0, 0, 0], 1)[0]?.id).toBe("cat");
    db.close();
  });

  it("keeps embedding-sized tables when reopened with defaults", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    const vector = Array.from({ length: embeddingDimensions() }, (_, index) =>
      index === 0 ? 1 : 0,
    );
    ensureVecTables(db);
    upsertVec(db, "text", "text-save", vector);
    upsertVec(db, "clip", "media-save", vector);
    ensureVecTables(db);
    expect(knnVec(db, "text", vector, 1)[0]?.id).toBe("text-save");
    expect(knnVec(db, "clip", vector, 1)[0]?.id).toBe("media-save");
    db.close();
  });

  it("leaves another model's 768-d vectors out of the backfill", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    createSaves(db);
    insertSave(db, "current", {
      text: unit(1),
      textModel: MODELS.text,
      clip: unit(1),
      clipModel: MODELS.clip,
    });
    insertSave(db, "mpnet", { text: unit(0), textModel: OLD_TEXT_MODEL });
    insertSave(db, "siglip", { clip: unit(0), clipModel: OLD_CLIP_MODEL });
    ensureVecTables(db);
    expect(backfillVecBatch(db, MODELS)).toEqual({
      processed: 2,
      hasMore: false,
    });
    expect(knnVec(db, "text", unit(0), 5).map((hit) => hit.id)).toEqual([
      "current",
    ]);
    expect(knnVec(db, "clip", unit(0), 5).map((hit) => hit.id)).toEqual([
      "current",
    ]);
    db.close();
  });

  it("prunes old-model rows already in the vec tables", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    createSaves(db);
    insertSave(db, "current", {
      text: unit(1),
      textModel: MODELS.text,
      clip: unit(1),
      clipModel: MODELS.clip,
    });
    insertSave(db, "mpnet", { text: unit(0), textModel: OLD_TEXT_MODEL });
    insertSave(db, "siglip", { clip: unit(0), clipModel: OLD_CLIP_MODEL });
    ensureVecTables(db);
    upsertVec(db, "text", "current", unit(1));
    upsertVec(db, "clip", "current", unit(1));
    upsertVec(db, "text", "mpnet", unit(0));
    upsertVec(db, "clip", "siglip", unit(0));
    upsertVec(db, "text", "deleted", unit(0));
    expect(knnVec(db, "text", unit(0), 1)[0]?.id).not.toBe("current");

    expect(pruneStaleVecRows(db, MODELS)).toBe(3);
    expect(knnVec(db, "text", unit(0), 5).map((hit) => hit.id)).toEqual([
      "current",
    ]);
    expect(knnVec(db, "clip", unit(0), 5).map((hit) => hit.id)).toEqual([
      "current",
    ]);
    expect(pruneStaleVecRows(db, MODELS)).toBe(0);
    expect(backfillVecBatch(db, MODELS).processed).toBe(0);
    db.close();
  });

  it("indexes a written vector only when the current model made it", (context) => {
    const db = openMemoryDb(context);
    expect(loadSqliteVec(db)).toBe(true);
    ensureVecTables(db);
    expect(syncVec(db, "text", "save", unit(0), MODELS.text, MODELS)).toBe(
      true,
    );
    expect(knnVec(db, "text", unit(0), 1)[0]?.id).toBe("save");
    expect(syncVec(db, "text", "save", unit(0), OLD_TEXT_MODEL, MODELS)).toBe(
      false,
    );
    expect(knnVec(db, "text", unit(0), 1)).toEqual([]);
    db.close();
  });
});
