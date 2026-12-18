import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { NewSave } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  embeddingDimensions,
  mediaEmbeddingVersion,
  textEmbeddingVersion,
} from "../../shared/embeddings";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { embeddingInputFingerprint } from "./embedding-input";
import { executeBatch } from "./executor";
import { knnVec } from "./vec-index";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const unit = Array.from({ length: embeddingDimensions() }, (_, at) =>
  at === 0 ? 1 : 0,
);
const VECTORS = {
  embedding: unit,
  embeddingModel: textEmbeddingVersion(),
  clipEmbedding: unit,
  clipModel: mediaEmbeddingVersion(),
} satisfies Partial<NewSave>;
const CLEARED = {
  embedding: null,
  embeddingModel: null,
  clipEmbedding: null,
  clipModel: null,
} satisfies Partial<NewSave>;

function write(before: Partial<NewSave>, patch: Partial<NewSave>) {
  return executeBatch([
    {
      kind: "update",
      model: "save",
      id: "photo",
      before,
      patch,
      meta: { actor: "user", actorReason: "test:vectors" },
    },
  ]);
}

describe.skipIf(!nativeAvailable())("vector index and Save edits", () => {
  let root = "";
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pond-executor-vectors-"));
    invalidatePaths();
    resolvePaths(join(root, "Vectors.pond"), root);
  });
  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(root, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("drops vectors an edit clears and puts back the ones an undo restores", async () => {
    const db = await getDb();
    await executeBatch([
      {
        kind: "create",
        model: "save",
        id: "photo",
        data: {
          id: "photo",
          source: "local",
          sourceId: "photo",
          url: "pond:local/photo",
          status: "complete",
        },
      },
    ]);
    const indexed = () =>
      (["text", "clip"] as const).filter(
        (kind) => knnVec(db.$raw, kind, unit, 1).length > 0,
      );

    await write(CLEARED, VECTORS);
    expect(indexed()).toEqual(["text", "clip"]);
    await write(VECTORS, CLEARED);
    expect(indexed()).toEqual([]);
    await write(CLEARED, VECTORS);
    expect(indexed()).toEqual(["text", "clip"]);
  });

  it("clears the recorded embedding input when an edit changes the embedded text", async () => {
    const db = await getDb();
    const stored = () => {
      const row = db.select().from(saves).where(eq(saves.id, "photo")).get();
      if (!row) throw new Error("the edited Save is missing");
      return row;
    };
    const input = embeddingInputFingerprint(stored());
    db.update(saves)
      .set({ embeddingInput: input })
      .where(eq(saves.id, "photo"))
      .run();

    const [rated] = await write({ rating: null }, { rating: 4 });
    expect(rated?.data).toEqual({ rating: 4 });
    expect(stored().embeddingInput).toBe(input);

    const [renamed] = await write({ title: null }, { title: "Glaze tests" });
    expect(renamed?.data).toEqual({
      title: "Glaze tests",
      embeddingInput: null,
    });
    expect(stored()).toMatchObject({
      embeddingModel: textEmbeddingVersion(),
      embeddingInput: null,
    });
  });
});
