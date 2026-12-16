import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { executeBatch } from "./executor";

function nativeAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const ids = Array.from({ length: 20 }, (_, at) => `save-${at}`);

function create(id: string): Transaction {
  return {
    kind: "create",
    model: "save",
    id,
    data: {
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "complete",
    },
  };
}

describe.skipIf(!nativeAvailable())("bulk edits", () => {
  let root = "";
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "pond-executor-bulk-"));
    invalidatePaths();
    resolvePaths(join(root, "Bulk.pond"), root);
    await executeBatch(ids.map(create));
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

  it("records one action per Save, in the order they were given", async () => {
    const actions = await executeBatch(
      ids.map((id, at): Transaction => ({
        kind: "update",
        model: "save",
        id,
        before: { rating: null },
        patch: { rating: (at % 5) + 1 },
      })),
    );
    expect(actions.map((action) => action.modelId)).toEqual(ids);
    expect(actions[7]).toMatchObject({
      action: "U",
      data: { rating: 3 },
      prevData: { rating: null },
    });
    const db = await getDb();
    const rows = db
      .select({ id: saves.id, rating: saves.rating })
      .from(saves)
      .all();
    expect(new Map(rows.map((row) => [row.id, row.rating]))).toEqual(
      new Map(ids.map((id, at) => [id, (at % 5) + 1])),
    );
  });

  it("keeps that order when the history takes more than one insert", async () => {
    const tagIds = Array.from({ length: 1100 }, (_, at) => `tag-${at}`);
    const actions = await executeBatch(
      tagIds.map((id): Transaction => ({
        kind: "create",
        model: "tag",
        id,
        data: { id, name: id },
      })),
    );
    expect(actions.map((action) => action.modelId)).toEqual(tagIds);
    const numbers = actions.map((action) => action.id);
    expect(numbers).toEqual(numbers.toSorted((left, right) => left - right));
  });

  it("changes nothing when one Save in the batch has moved on", async () => {
    const db = await getDb();
    const trashed = () =>
      db
        .select({ id: saves.id, deletedAt: saves.deletedAt })
        .from(saves)
        .all()
        .filter((row) => row.deletedAt).length;
    const trash = ids.map((id): Transaction => ({
      kind: "trash",
      model: "save",
      id,
    }));
    const stale: Transaction = {
      kind: "update",
      model: "save",
      id: "save-0",
      before: { rating: 5 },
      patch: { rating: 1 },
    };
    await expect(executeBatch([...trash, stale])).rejects.toThrow(
      "The Save changed",
    );
    expect(trashed()).toBe(0);
    await executeBatch(trash);
    expect(trashed()).toBe(ids.length);
    await executeBatch(
      ids.map((id): Transaction => ({ kind: "untrash", model: "save", id })),
    );
    expect(trashed()).toBe(0);
  });
});
