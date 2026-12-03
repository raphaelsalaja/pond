import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SOURCE_SYNC_PREFS, saves, tasks } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import { executeBatch } from "../executor";
import { invalidatePrefs } from "../prefs";
import { createAccount } from "../sync/accounts";
import { enqueue } from "./enqueue";
import { applyImportFilter } from "./import-filter";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function load(id: string): Promise<Save> {
  const db = await getDb();
  const save = db.select().from(saves).where(eq(saves.id, id)).get();
  if (!save) throw new Error(`missing Save ${id}`);
  return save;
}

async function taskStatuses(id: string): Promise<Set<string>> {
  const db = await getDb();
  const rows = db.select().from(tasks).where(eq(tasks.saveId, id)).all();
  return new Set(rows.map((row) => row.status));
}

/** A text post from an Account that imports only images. */
async function syncFilteredPost(url: string): Promise<string> {
  const { id } = await enqueue(url, {
    trigger: "sync:twitter",
    accountId: "images-only",
  });
  expect(await applyImportFilter(await load(id))).toBe(true);
  expect((await load(id)).status).toBe("skipped");
  return id;
}

describe.skipIf(!nativeSqliteAvailable())("saving a skipped post again", () => {
  let dir = "";

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "pond-resave-skipped-"));
    app.setPath("userData", dir);
    invalidatePaths();
    invalidatePrefs();
    resolvePaths(join(dir, "Resave Skipped.pond"), dir);
    await createAccount({
      source: "twitter",
      id: "images-only",
      sync: {
        ...DEFAULT_SOURCE_SYNC_PREFS,
        importScope: { mediaKinds: ["image"] },
      },
    });
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    invalidatePrefs();
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch (error) {
      /** Pond keeps `global.db` open until the process ends, and Windows can't delete an open file. */
      if (process.platform !== "win32") throw error;
    }
  });

  it("brings back a post an import filter skipped, and the filter keeps it", async () => {
    const url = "https://x.com/alice/status/9040001";
    const id = await syncFilteredPost(url);

    expect(await enqueue(url, { trigger: "user:quickAdd" })).toEqual({
      id,
      created: false,
      restored: true,
    });

    const revived = await load(id);
    expect(revived.status).toBe("ingesting");
    expect(revived.rawJson?.importFilter).toBeUndefined();
    expect(await taskStatuses(id)).toEqual(new Set(["pending"]));
    expect(await applyImportFilter(revived)).toBe(false);
    expect((await load(id)).status).toBe("ingesting");
  });

  it("brings back a skipped post that is also in Trash", async () => {
    const url = "https://x.com/alice/status/9040002";
    const id = await syncFilteredPost(url);
    await executeBatch([
      {
        kind: "trash",
        model: "save",
        id,
        meta: { actor: "user", actorReason: "test:trash" },
      },
    ]);

    await enqueue(url, { trigger: "user:quickAdd" });

    expect(await load(id)).toMatchObject({
      status: "ingesting",
      deletedAt: null,
    });
    expect(await taskStatuses(id)).toEqual(new Set(["pending"]));
  });

  it("reads the Capture the extension sends with the skipped post", async () => {
    const url = "https://x.com/alice/status/9040005";
    const id = await syncFilteredPost(url);

    await enqueue(url, {
      trigger: "capture",
      seed: {
        title: "Seeded post",
        rawJson: {
          capture: { id: "9040005", source: "twitter", url, media: [] },
          extractorId: "test",
          extractedAt: new Date().toISOString(),
        },
      },
    });

    const revived = await load(id);
    expect(revived).toMatchObject({
      status: "ingesting",
      title: "Seeded post",
    });
    expect(revived.rawJson?.capture.id).toBe("9040005");
    expect(await applyImportFilter(revived)).toBe(false);
  });

  it("leaves the post skipped when a sync or watch lists it again", async () => {
    const url = "https://x.com/alice/status/9040003";
    const id = await syncFilteredPost(url);

    for (const trigger of ["sync:twitter", "watch:twitter"]) {
      expect(await enqueue(url, { trigger })).toEqual({ id, created: false });
      expect((await load(id)).status).toBe("skipped");
    }
  });

  it("keeps a synced post you save before its filter runs", async () => {
    const url = "https://x.com/alice/status/9040004";
    const { id } = await enqueue(url, {
      trigger: "sync:twitter",
      accountId: "images-only",
    });

    await enqueue(url, { trigger: "user:quickAdd" });

    expect(await applyImportFilter(await load(id))).toBe(false);
  });
});
