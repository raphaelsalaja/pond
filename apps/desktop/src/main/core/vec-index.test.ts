import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import type { TestContext } from "vitest";
import {
  embeddingDimensions,
  mediaEmbeddingVersion,
  normalizedEmbeddingVector,
} from "../../shared/embeddings";
import { initializePondSchema } from "../db";
import { scanDuplicatesIn } from "./duplicates";
import { mulberry32, normalize } from "./explore/layout-math";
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

/** A unit vector `distance` from the one along `axis`, turned toward `side`. */
function beside(axis: number, distance: number, side: number): Array<number> {
  const cosine = 1 - (distance * distance) / 2;
  const vector = unit(axis).map((value) => value * cosine);
  vector[side] = Math.sqrt(1 - cosine * cosine);
  return vector;
}

function openLibrary(context: TestContext) {
  const db = openMemoryDb(context);
  expect(initializePondSchema(db)).toBe(true);
  const insert = db.prepare(
    `INSERT INTO saves (id, source, source_id, url, saved_at, files, status, deleted_at, clip_model, clip_embedding)
     VALUES (@id, 'local', @id, 'pond:local/' || @id, 0, '[]', @status, @deleted, @model, @vector)`,
  );
  const add = (
    id: string,
    vector: Array<number> | null,
    indexed = vector,
    save: { status?: string; deleted?: number; model?: string } = {},
  ) => {
    insert.run({
      id,
      status: "complete",
      deleted: null,
      model: mediaEmbeddingVersion(),
      ...save,
      vector: vector && JSON.stringify(vector),
    });
    if (indexed) upsertVec(db, "clip", id, indexed);
  };
  const scan = (ids?: Array<string>) =>
    scanDuplicatesIn(db, { ids, classifyUrl: () => null })
      .pairs.map((pair) => pair.ids.join(" "))
      .toSorted();
  /** What each Save's own vector gets from the index: 9 neighbors, no further than 0.04. */
  const askEach = (own: ReadonlyMap<string, Array<number>>) => {
    const pairs = new Set<string>();
    for (const [id, vector] of own) {
      for (const near of knnVec(
        db,
        "clip",
        normalizedEmbeddingVector(vector),
        9,
      )) {
        if (near.id === id || !own.has(near.id) || near.distance > 0.04) {
          continue;
        }
        pairs.add([id, near.id].toSorted().join(" "));
      }
    }
    return [...pairs].toSorted();
  };
  return { db, add, scan, askEach };
}

describe("Find Duplicates over the index", () => {
  it("compares a Save by its own vector when the index holds another", (context) => {
    const { db, add, scan } = openLibrary(context);
    add("a", unit(0));
    add("behind", unit(0), unit(2));
    add("waiting", unit(0), null);
    add("cleared", null, unit(0));
    add("malformed", [1], unit(0));
    expect(scan()).toEqual(["a behind", "a waiting"]);
    expect(scan(["behind"])).toEqual(["a behind"]);
    db.close();
  });

  it.for([1, 2, 3, 4, 5, 6])(
    "finds what asking for every Save finds, seed %i",
    (seed, context) => {
      const { db, add, scan, askEach } = openLibrary(context);
      const random = mulberry32(seed);
      const below = (count: number) => Math.floor(random() * count);
      /** A distance at the cutoff is left to the index, so half the seeds have none. */
      const atCutoff = seed % 2 ? [] : [0.04 - 1e-7, 0.04 + 1e-7];
      const distances = [0, 0, 0.01, 0.03, 0.05, ...atCutoff];
      const own = new Map<string, Array<number>>();
      db.transaction(() => {
        for (let index = 0; index < 240; index += 1) {
          const id = `save-${index}`;
          /** One crowded center, some shared ones, and many Saves on their own. */
          const crowd = random();
          const axis =
            crowd < 0.1 ? 0 : crowd < 0.4 ? 1 + below(30) : 40 + index;
          const vector = beside(
            axis,
            distances[below(distances.length)] ?? 0,
            /** Toward another shared center, since the search projects along lines between Saves. */
            (axis + 1 + below(30)) % 31,
          );
          const kind = random();
          if (kind < 0.05) add(id, null, vector);
          else if (kind < 0.1) add(id, vector, vector, { deleted: 1 });
          else if (kind < 0.15) add(id, vector, vector, { status: "pending" });
          else if (kind < 0.2) add(id, vector, vector, { model: "another" });
          else {
            own.set(id, vector);
            if (kind < 0.3) add(id, vector, null);
            else if (kind < 0.4) add(id, vector, unit(1 + below(30)));
            else if (kind < 0.5) {
              add(
                id,
                vector.map((value) => value * 3),
                vector,
              );
            } else add(id, vector);
          }
        }
      })();
      const expected = askEach(own);
      expect(expected.length).toBeGreaterThan(40);
      expect(scan()).toEqual(expected);
      db.close();
    },
  );

  it("rounds as the index does at the cutoff", (context) => {
    const { db, add, scan, askEach } = openLibrary(context);
    const random = mulberry32(1);
    const direction = () => {
      const vector = Float32Array.from(unit(0), () => random() - 0.5);
      normalize(vector);
      return vector;
    };
    const own = new Map<string, Array<number>>();
    db.transaction(() => {
      for (let index = 0; index < 150; index += 1) {
        const from = direction();
        const toward = direction();
        const distance = 0.04 + (random() - 0.5) * 1e-7;
        const along = from.reduce(
          (sum, value, at) => sum + value * (toward[at] ?? 0),
          0,
        );
        const cosine = 1 - (distance * distance) / 2;
        const sine = Math.sqrt((1 - cosine * cosine) / (1 - along * along));
        const near = Array.from(
          from,
          (value, at) =>
            value * cosine + ((toward[at] ?? 0) - along * value) * sine,
        );
        own.set(`from-${index}`, [...from]).set(`near-${index}`, near);
      }
      for (const [id, vector] of own) add(id, vector);
    })();
    const expected = askEach(own);
    expect(expected.length).toBeGreaterThan(25);
    expect(expected.length).toBeLessThan(125);
    expect(scan()).toEqual(expected);
    db.close();
  });
});
