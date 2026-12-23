import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncActor } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { openSqlite } from "../database/client";
import { migratePond } from "../database/migrations";
import { closeDb, getDb } from "../db";
import type { Db } from "../db";
import { invalidatePaths, resolvePaths } from "../paths";
import { executeBatch } from "./executor";
import { createMutationQueue } from "./mutation-queue";
import {
  organizationFile,
  reloadOrganizationBundle,
  writeOrganizationBundle,
} from "./organization-bundle";
import {
  createEnqueueBundle,
  openEnqueuePersistence,
} from "./pipeline/enqueue-persistence";
import { applySeedToExistingSave, persistEnrichment } from "./pipeline/seed";
import { applySavePatch } from "./pipeline/workers/apply";
import { reconcileLibraryIndex } from "./scan";
import { ensureSyncActionsRing, trimSyncActions } from "./sync-actions-ring";
import {
  forgetTagsText,
  reloadTagsWithActions,
  writeTagsBundle,
} from "./tags-bundle";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

/** Adds `rows` changes in one statement, named `<actor>-1` onwards, and returns how many it reports. */
function addRows(sqlite: Database.Database, actor: string, rows: number) {
  return sqlite
    .prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?)
       INSERT INTO sync_actions (model_name, model_id, action, actor)
         SELECT 'save', ? || '-' || i, 'U', ? FROM n
       RETURNING id`,
    )
    .all(rows, actor, actor).length;
}

function rowsOf(sqlite: Database.Database, actor: string): Array<string> {
  return z
    .array(z.string())
    .parse(
      sqlite
        .prepare(
          "SELECT model_id FROM sync_actions WHERE actor = ? ORDER BY id",
        )
        .pluck()
        .all(actor),
    );
}

/** The newest id ever given out, so how many changes were logged. */
function lastId(sqlite: Database.Database): number {
  return z
    .number()
    .parse(
      sqlite
        .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'sync_actions'")
        .pluck()
        .get(),
    );
}

function schemaVersion(sqlite: Database.Database): number {
  return z.number().parse(sqlite.pragma("schema_version", { simple: true }));
}

function edit(actor: SyncActor) {
  return async (step: number): Promise<void> => {
    await executeBatch([
      {
        kind: "update",
        model: "save",
        id: "held",
        before: {},
        patch: { rating: (step % 5) + 1 },
        meta: { actor },
      },
    ]);
  };
}

function seeded(step: number): RawJson {
  return {
    capture: {
      id: "held",
      source: "web",
      url: "https://example.com/held",
      description: `Post ${step}`,
      media: [],
    },
    extractorId: "web-list-seed",
    extractedAt: new Date(step).toISOString(),
  };
}

async function enqueueSome(step: number): Promise<void> {
  const { insertBundles } = await openEnqueuePersistence();
  const bundles = Array.from({ length: 7 }, (_, at) =>
    createEnqueueBundle(
      {
        source: "web",
        sourceId: `queued-${step}-${at}`,
        url: `https://example.com/${step}/${at}`,
        listKinds: [],
      },
      {},
      new Date(),
      "pipeline:enqueue",
    ),
  );
  await insertBundles(bundles, bundles.length, () => {});
}

describe.skipIf(!nativeSqliteAvailable())("sync actions ring", () => {
  const opened: Array<Database.Database> = [];
  let directory = "";

  beforeEach(async () => {
    directory = await mkdtemp(join(tmpdir(), "pond-change-log-"));
  });

  afterEach(async () => {
    for (const sqlite of opened.splice(0)) sqlite.close();
    await rm(directory, { recursive: true, force: true });
  });

  function open(file = ":memory:"): Database.Database {
    const sqlite = openSqlite(file);
    opened.push(sqlite);
    migratePond(sqlite);
    return sqlite;
  }

  it("keeps the newest changes of each actor, even one this version doesn't know", () => {
    const sqlite = open();
    for (const actor of ["agent", "user", "system", "ai"]) {
      addRows(sqlite, actor, 5);
    }
    addRows(sqlite, "agent", 1);

    trimSyncActions(sqlite, 3);

    expect(rowsOf(sqlite, "agent")).toEqual(["agent-4", "agent-5", "agent-1"]);
    for (const actor of ["user", "system", "ai"]) {
      expect(rowsOf(sqlite, actor)).toEqual(
        [3, 4, 5].map((n) => `${actor}-${n}`),
      );
    }
  });

  it("keeps your own changes through heavy background work", () => {
    const sqlite = open();
    ensureSyncActionsRing(sqlite);
    addRows(sqlite, "user", 5);
    for (let batch = 0; batch < 30; batch += 1) addRows(sqlite, "system", 700);

    expect(rowsOf(sqlite, "user")).toHaveLength(5);
    expect(rowsOf(sqlite, "system").length).toBeGreaterThanOrEqual(5000);
    expect(rowsOf(sqlite, "system").length).toBeLessThan(5500);
  });

  it("trims during one insert larger than the ring and still returns every row", () => {
    const sqlite = open();
    ensureSyncActionsRing(sqlite);

    expect(addRows(sqlite, "system", 12_300)).toBe(12_300);

    const kept = rowsOf(sqlite, "system");
    expect(kept.length).toBeLessThan(5500);
    expect(kept.slice(-5000)).toEqual(
      Array.from({ length: 5000 }, (_, at) => `system-${7301 + at}`),
    );
  });

  it("brings back trimmed rows when the insert rolls back, then trims again", () => {
    const sqlite = open();
    ensureSyncActionsRing(sqlite, 20, 10);
    addRows(sqlite, "system", 25);
    const before = rowsOf(sqlite, "system");

    expect(() =>
      sqlite.transaction(() => {
        addRows(sqlite, "system", 95);
        throw new Error("the batch failed");
      })(),
    ).toThrow("the batch failed");
    expect(rowsOf(sqlite, "system")).toEqual(before);

    for (let at = 0; at < 50; at += 1) {
      addRows(sqlite, "system", 1);
      expect(rowsOf(sqlite, "system").length).toBeLessThan(30);
    }
  });

  it("trims inserts from another process that never set up the ring", () => {
    const file = join(directory, "index.db");
    ensureSyncActionsRing(open(file), 20, 10);
    const older = open(file);

    addRows(older, "system", 100);

    expect(rowsOf(older, "system").length).toBeLessThan(30);
  });

  it("reopens without a schema write, so another process mid-write doesn't block it", () => {
    const file = join(directory, "index.db");
    const first = open(file);
    ensureSyncActionsRing(first);
    const second = open(file);
    const version = schemaVersion(second);
    second.pragma("busy_timeout = 0");

    first.exec("BEGIN IMMEDIATE");
    expect(() => ensureSyncActionsRing(second)).not.toThrow();
    first.exec("COMMIT");

    expect(schemaVersion(second)).toBe(version);
  });

  it("shrinks an oversized log a step at a time as changes arrive", () => {
    const sqlite = open();
    addRows(sqlite, "system", 8000);
    ensureSyncActionsRing(sqlite);

    addRows(sqlite, "system", 500);
    expect(rowsOf(sqlite, "system")).toHaveLength(7500);
    addRows(sqlite, "system", 3000);

    expect(rowsOf(sqlite, "system")).toHaveLength(5000);
  });

  it("replaces a trigger another version installed", () => {
    const sqlite = open();
    ensureSyncActionsRing(sqlite, 20, 10);
    ensureSyncActionsRing(sqlite, 40, 10);

    addRows(sqlite, "system", 200);

    expect(rowsOf(sqlite, "system")).toHaveLength(40);
  });

  describe("in an open Library", () => {
    const BACKGROUND = { source: "web", status: "complete" } as const;
    let db: Db;
    let root = "";

    beforeEach(async () => {
      app.setPath("userData", directory);
      invalidatePaths();
      root = resolvePaths(join(directory, "Log.pond")).libraryRoot;
      await mkdir(root, { recursive: true });
      db = await getDb();
    });

    afterEach(() => {
      closeDb();
      invalidatePaths();
    });

    async function scanEdited(step: number): Promise<void> {
      const folder = join(root, "items", "scanned.info");
      await mkdir(folder, { recursive: true });
      await writeFile(
        join(folder, "info.json"),
        JSON.stringify({
          schema: 3,
          id: "scanned",
          ...BACKGROUND,
          sourceId: "scanned",
          url: "https://example.com/scanned",
          title: `Edit ${step}`,
          tags: [],
          folderIds: [],
          files: [],
        }),
      );
      await reconcileLibraryIndex({
        db,
        root,
        mutate: createMutationQueue().run,
        changed: () => {},
      });
    }

    it.each<[string, SyncActor, (step: number) => Promise<void>]>([
      ["your edits", "user", edit("user")],
      ["a fish's edits", "agent", edit("agent")],
      ["Library scans", "system", scanEdited],
      ["the ingest queue", "system", enqueueSome],
      [
        "enrichment",
        "system",
        async (step) => {
          await applySavePatch(
            "held",
            { caption: `Caption ${step}` },
            { actorReason: "pipeline:caption" },
          );
        },
      ],
      [
        "a reseeded Save",
        "system",
        (step) =>
          applySeedToExistingSave("held", {
            title: `Seed ${step}`,
            rawJson: seeded(step),
          }),
      ],
      [
        "a merged seed",
        "system",
        (step) =>
          persistEnrichment("held", {
            changed: true,
            didFillAvatarUrl: false,
            filled: ["title"],
            rawJson: seeded(step),
          }),
      ],
      [
        "a changed tags.json",
        "system",
        async () => {
          writeTagsBundle(db, root);
          forgetTagsText(db, root);
          reloadTagsWithActions(db, root, "library-scan");
        },
      ],
      [
        "a changed organization.json",
        "system",
        async () => {
          writeOrganizationBundle(db, root);
          organizationFile.forget(db, root);
          reloadOrganizationBundle(db, root, "library-scan");
        },
      ],
    ])("bounds changes from %s", async (_writer, actor, write) => {
      await executeBatch([
        {
          kind: "create",
          model: "save",
          id: "held",
          data: {
            id: "held",
            ...BACKGROUND,
            sourceId: "held",
            url: "https://example.com/held",
          },
        },
      ]);
      ensureSyncActionsRing(db.$raw, 20, 10);
      for (let step = 0; step < 60; step += 1) await write(step);

      expect(lastId(db.$raw)).toBeGreaterThanOrEqual(60);
      expect(rowsOf(db.$raw, actor).length).toBeGreaterThanOrEqual(20);
      expect(rowsOf(db.$raw, actor).length).toBeLessThan(30);
    });

    it("clears the rows an older version left when the index opens again", async () => {
      db.$raw.exec("DROP TRIGGER IF EXISTS sync_actions_ring");
      addRows(db.$raw, "user", 40);
      addRows(db.$raw, "system", 18_000);
      addRows(db.$raw, "ai", 6000);
      closeDb();

      const { $raw } = await getDb();

      await expect.poll(() => rowsOf($raw, "system")[0]).toBe("system-13001");
      await expect.poll(() => rowsOf($raw, "ai")[0]).toBe("ai-1001");
      expect(rowsOf($raw, "system")).toHaveLength(5000);
      expect(rowsOf($raw, "ai")).toHaveLength(5000);
      expect(rowsOf($raw, "user")).toHaveLength(40);
    });
  });
});
