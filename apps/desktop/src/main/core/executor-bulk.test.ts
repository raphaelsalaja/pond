import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { bulkQueries } from "../ipc/queries/bulk";
import { savesMutationQueries } from "../ipc/queries/saves-mutation";
import { savesReadQueries } from "../ipc/queries/saves-read";
import { invalidatePaths, resolvePaths, saveDir } from "../paths";
import { readEnrichmentSidecar } from "./enrichment-sidecar";
import { executeBatch } from "./executor";
import { recordBatchForUndo, redoLatest, undoLatest } from "./undo";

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

  it("writes agent text to the index and sidecar, with Undo and Redo", async () => {
    const id = "derived-save";
    await executeBatch([create(id)]);
    const setDerived = bulkQueries["saves.setDerived"];
    const text = {
      caption: "A red bicycle.",
      ocrText: "SALE",
      transcript: "See you tomorrow.",
    };
    const stamped = {
      ...text,
      captionModel: "agent:test-model",
      ocrModel: "agent:test-model",
      transcriptModel: "agent:test-model",
    };
    const input = { model: "test-model", items: [{ id, ...text }] };
    const db = await getDb();
    const read = () => db.select().from(saves).where(eq(saves.id, id)).get();
    const search = db.$raw.prepare(
      "SELECT id FROM saves_fts WHERE saves_fts MATCH ?",
    );
    const match = "caption:bicycle AND ocr_text:sale AND transcript:tomorrow";
    expect(search.get(match)).toBeUndefined();
    await expect(setDerived(input)).resolves.toEqual({
      changed: 1,
      undoId: expect.any(String),
    });
    expect(read()).toMatchObject(stamped);
    await expect(savesReadQueries["saves.transcript"]({ id })).resolves.toEqual(
      { transcript: text.transcript },
    );
    expect(search.get(match)).toEqual({ id });
    await expect(readEnrichmentSidecar(id)).resolves.toMatchObject(stamped);
    await expect(setDerived(input)).resolves.toEqual({
      changed: 0,
      undoId: null,
    });
    await savesMutationQueries["saves.patchDerived"]({
      id,
      patch: { caption: "Late local result", captionModel: "local-model" },
    });
    expect(read()).toMatchObject(stamped);
    await expect(undoLatest()).resolves.toMatchObject({ ok: true });
    expect(read()).toMatchObject({
      caption: null,
      ocrText: null,
      transcript: null,
      captionModel: null,
    });
    await expect(readEnrichmentSidecar(id)).resolves.toBeNull();
    expect(search.get(match)).toBeUndefined();
    await expect(redoLatest()).resolves.toMatchObject({ ok: true });
    expect(read()).toMatchObject(stamped);
    expect(search.get(match)).toEqual({ id });
    await expect(readEnrichmentSidecar(id)).resolves.toMatchObject(stamped);
  });

  it("refuses a batch with a Save in Trash before editing another Save", async () => {
    const active = "derived-active";
    const trashed = "derived-trashed";
    await executeBatch([create(active), create(trashed)]);
    await executeBatch([{ kind: "trash", model: "save", id: trashed }]);
    await expect(
      bulkQueries["saves.setDerived"]({
        model: "test-model",
        items: [
          { id: active, caption: "First." },
          { id: trashed, caption: "Second." },
        ],
      }),
    ).rejects.toThrow("Trash");
    await expect(readEnrichmentSidecar(active)).resolves.toBeNull();
    const db = await getDb();
    expect(
      db.select().from(saves).where(eq(saves.id, active)).get()?.caption,
    ).toBeNull();
  });

  it("replaces agent text only when a person asked to replace that agent's text", async () => {
    const id = "derived-replaced";
    await executeBatch([create(id)]);
    await bulkQueries["saves.setDerived"]({
      model: "test-model",
      items: [{ id, caption: "Agent caption.", ocrText: "AGENT" }],
    });
    const db = await getDb();
    const read = () => db.select().from(saves).where(eq(saves.id, id)).get();
    const patch = {
      caption: "Local caption.",
      captionModel: "local-model",
      ocrText: "LOCAL",
      ocrModel: "local-model",
    };
    const patchDerived = savesMutationQueries["saves.patchDerived"];

    await patchDerived({
      id,
      patch,
      replaces: { captionModel: "agent:an-earlier-model" },
    });
    expect(read()).toMatchObject({
      caption: "Agent caption.",
      ocrText: "AGENT",
    });

    await patchDerived({
      id,
      patch,
      replaces: { captionModel: "agent:test-model" },
    });
    const replaced = {
      caption: "Local caption.",
      captionModel: "local-model",
      ocrText: "AGENT",
      ocrModel: "agent:test-model",
    };
    expect(read()).toMatchObject(replaced);
    await expect(readEnrichmentSidecar(id)).resolves.toMatchObject(replaced);
  });

  it("keeps a transcript from the site's own captions", async () => {
    const id = "derived-captions";
    await executeBatch([create(id)]);
    const site = { transcript: "Site words.", transcriptModel: "captions" };
    await savesMutationQueries["saves.patchDerived"]({ id, patch: site });
    const setDerived = bulkQueries["saves.setDerived"];
    await expect(
      setDerived({
        model: "test-model",
        items: [{ id, caption: "A clip.", transcript: "Agent words." }],
      }),
    ).rejects.toThrow(id);
    await expect(
      setDerived({ model: "test-model", items: [{ id, caption: "A clip." }] }),
    ).resolves.toMatchObject({ changed: 1 });
    await expect(readEnrichmentSidecar(id)).resolves.toMatchObject({
      ...site,
      caption: "A clip.",
    });
  });

  it("keeps the sidecar in step when an image edit is undone", async () => {
    const id = "derived-image-edit";
    await executeBatch([create(id)]);
    await savesMutationQueries["saves.patchDerived"]({
      id,
      patch: { caption: "A bicycle.", captionModel: "local-model" },
    });
    /** Image compression and image edits write new colors this way. */
    const edit: Transaction = {
      kind: "update",
      model: "save",
      id,
      before: { blurhash: null },
      patch: { blurhash: "edited" },
    };
    await executeBatch([edit]);
    recordBatchForUndo([edit]);
    const caption = { caption: "A bicycle.", captionModel: "local-model" };
    await expect(readEnrichmentSidecar(id)).resolves.toEqual({
      ...caption,
      blurhash: "edited",
    });
    await expect(undoLatest()).resolves.toMatchObject({ ok: true });
    await expect(readEnrichmentSidecar(id)).resolves.toEqual(caption);
  });

  it("changes nothing when a Save's folder is missing", async () => {
    const kept = "derived-kept";
    const missing = "derived-missing";
    await executeBatch([create(kept), create(missing)]);
    rmSync(saveDir(missing), { recursive: true });
    await expect(
      bulkQueries["saves.setDerived"]({
        model: "test-model",
        items: [
          { id: kept, caption: "First." },
          { id: missing, caption: "Second." },
        ],
      }),
    ).rejects.toThrow();
    const db = await getDb();
    expect(
      db.select().from(saves).where(eq(saves.id, kept)).get()?.caption,
    ).toBeNull();
    await expect(readEnrichmentSidecar(kept)).resolves.toBeNull();
    expect(existsSync(saveDir(missing))).toBe(false);
  });
});
