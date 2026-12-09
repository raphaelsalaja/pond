import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { migratePond } from "../../database/migrations";
import { initializePondSchema } from "../../db";
import { scanDuplicatesIn } from "../duplicates";
import {
  drainSaveRelations,
  ensureSaveRelations,
  rebuildSaveRelations,
  recordDuplicatePairs,
  separateRelations,
  syncSeparateRelations,
} from "./save-relations";
import { walkRelations } from "./walk";
import type { WalkOptions } from "./walk";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const RowSchema = z.object({
  kind: z.string(),
  save_id: z.string(),
  target: z.string(),
  detail: z.string().nullable(),
});

const opened: Array<Database.Database> = [];
afterEach(() => {
  for (const db of opened.splice(0)) db.close();
});

function open(): Database.Database {
  const db = new Database(":memory:");
  opened.push(db);
  initializePondSchema(db, () => false);
  return db;
}

interface SaveInput {
  source?: string;
  sourceId?: string;
  url?: string;
  description?: string | null;
  rawJson?: unknown;
  rawSlim?: unknown;
  savedAt?: number;
  files?: unknown;
}

function insert(db: Database.Database, id: string, save: SaveInput = {}) {
  db.prepare(
    `INSERT INTO saves (id, source, source_id, url, description, raw_json, raw_slim, saved_at, files)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    save.source ?? "local",
    save.sourceId ?? id,
    save.url ?? `pond:local/${id}`,
    save.description ?? null,
    save.rawJson === undefined ? null : JSON.stringify(save.rawJson),
    save.rawSlim === undefined ? null : JSON.stringify(save.rawSlim),
    save.savedAt ?? 0,
    JSON.stringify(save.files ?? []),
  );
}

function rows(db: Database.Database, drain = true) {
  if (drain) drainSaveRelations(db);
  return z
    .array(RowSchema)
    .parse(
      db
        .prepare(
          "SELECT kind, save_id, target, detail FROM save_relations ORDER BY kind, save_id, target",
        )
        .all(),
    )
    .map(
      (row) =>
        `${row.kind} ${row.save_id} ${row.target}${row.detail ? ` ${row.detail}` : ""}`,
    );
}

interface CaptureExtra {
  quoted?: unknown;
  card?: { url: string };
}

const tweet = (id: string, extra: CaptureExtra = {}) => ({
  capture: {
    id,
    source: "twitter",
    url: `https://x.com/a/status/${id}`,
    media: [],
    ...extra,
  },
  extractorId: "test",
  extractedAt: "2026-01-01",
});

/** Every relation kind a Save can state, from Saves of every shape. */
function seedLibrary(db: Database.Database) {
  insert(db, "note", {
    description:
      "See [A](pond://item/a) and [B](pond://item/b%20c?library=x), [me](pond://item/note)",
  });
  insert(db, "a");
  insert(db, "b c");
  insert(db, "split1", {
    source: "instagram",
    rawSlim: { capture: {}, split: { sourceId: "DAbC", media: [0] } },
  });
  insert(db, "split2", {
    source: "instagram",
    rawSlim: { capture: {}, split: { sourceId: "DAbC", media: [1] } },
  });
  insert(db, "quoter", {
    source: "twitter",
    sourceId: "100",
    rawJson: tweet("100", {
      quoted: tweet("200").capture,
      card: { url: "https://example.com/post" },
    }),
  });
  insert(db, "quoted", { source: "twitter", sourceId: "200" });
  insert(db, "article", { source: "web", url: "https://example.com/post" });
  insert(db, "broken", { rawJson: undefined });
  db.prepare(
    "UPDATE saves SET raw_json = '{not json' WHERE id = 'broken'",
  ).run();
}

function dirty(db: Database.Database) {
  return z
    .array(z.object({ save_id: z.string() }))
    .parse(
      db
        .prepare("SELECT save_id FROM save_relations_dirty ORDER BY save_id")
        .all(),
    )
    .map((row) => row.save_id);
}

const SEEDED = [
  "card quoter https://example.com/post",
  "mention note a",
  "mention note b c",
  "post split1 instagram:DAbC",
  "post split2 instagram:DAbC",
  "quote quoter twitter:200",
];

describe.skipIf(!nativeSqliteAvailable())("save relations", () => {
  it("reads every relation a Save states, and skips links to itself and malformed JSON", () => {
    const db = open();
    seedLibrary(db);
    expect(rows(db)).toEqual(SEEDED);
  });

  it("backfills a Library indexed before the table existed", () => {
    const db = new Database(":memory:");
    opened.push(db);
    migratePond(db);
    seedLibrary(db);
    ensureSaveRelations(db);
    expect(rows(db)).toEqual(SEEDED);
  });

  it("queues Note text for the app's parser and leaves the rest to built-in SQL", () => {
    const db = open();
    seedLibrary(db);
    db.exec("DELETE FROM save_relations WHERE kind = 'mention'");
    db.exec(
      "UPDATE saves SET description = description || ' ' WHERE id = 'note'",
    );
    expect(dirty(db)).toEqual(["note"]);
    expect(rows(db, false).filter((row) => row.startsWith("mention"))).toEqual(
      [],
    );
    expect(drainSaveRelations(db)).toBe(1);
    expect(dirty(db)).toEqual([]);
    expect(rows(db, false)).toEqual(SEEDED);
    expect(drainSaveRelations(db)).toBe(0);
  });

  it("lets a connection without Pond's functions write Saves, and catches up on the next open", () => {
    const directory = mkdtempSync(join(tmpdir(), "pond-relations-"));
    const file = join(directory, "index.db");
    /** Every connection closes before the folder goes, or Windows refuses to delete the open file. */
    const connections: Array<Database.Database> = [];
    const connect = () => {
      const db = new Database(file);
      connections.push(db);
      return db;
    };
    try {
      const first = connect();
      initializePondSchema(first, () => false);
      insert(first, "a");
      first.close();

      /** An older Pond or the sqlite3 shell: none of Pond's SQL functions are registered. */
      const bare = connect();
      insert(bare, "note", { description: "[A](pond://item/a)" });
      insert(bare, "split1", {
        source: "instagram",
        rawSlim: { capture: {}, split: { sourceId: "P", media: [0] } },
      });
      bare
        .prepare("UPDATE saves SET description = ?, title = 't' WHERE id = 'a'")
        .run("[N](pond://item/note)");
      bare.prepare("DELETE FROM saves WHERE id = 'split1'").run();
      expect(rows(bare, false)).toEqual([]);
      expect(dirty(bare)).toEqual(["a", "note"]);
      bare.close();

      const next = connect();
      initializePondSchema(next, () => false);
      expect(dirty(next)).toEqual([]);
      expect(rows(next, false)).toEqual(["mention a note", "mention note a"]);
    } finally {
      for (const db of connections) if (db.open) db.close();
      rmSync(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    }
  });

  it("rebuilds the same rows from zero", () => {
    const db = open();
    seedLibrary(db);
    db.exec("DELETE FROM save_relations");
    expect(rebuildSaveRelations(db)).toBe(SEEDED.length);
    expect(rows(db)).toEqual(SEEDED);
  });

  it("rebuilds once when the triggers come from an older version", () => {
    const db = open();
    seedLibrary(db);
    db.exec(`
      DELETE FROM save_relations;
      DROP TRIGGER save_relations_ai;
      CREATE TRIGGER save_relations_ai AFTER INSERT ON saves BEGIN SELECT 1; END;
    `);
    ensureSaveRelations(db);
    expect(rows(db)).toEqual(SEEDED);
    insert(db, "late", { description: "[A](pond://item/a)" });
    expect(rows(db)).toContain("mention late a");
  });

  it("follows edits and deletes, and leaves other columns alone", () => {
    const db = open();
    seedLibrary(db);
    db.prepare("UPDATE saves SET description = ? WHERE id = 'note'").run(
      "[B](pond://item/split1)",
    );
    db.prepare("UPDATE saves SET raw_slim = NULL WHERE id = 'split2'").run();
    db.prepare("UPDATE saves SET raw_json = ? WHERE id = 'quoter'").run(
      JSON.stringify(tweet("100")),
    );
    db.prepare(
      "UPDATE saves SET title = 'x', caption = 'y' WHERE id = 'split1'",
    ).run();
    expect(rows(db)).toEqual([
      "mention note split1",
      "post split1 instagram:DAbC",
    ]);

    db.prepare(
      "UPDATE saves SET source = 'pinterest' WHERE id = 'split1'",
    ).run();
    expect(rows(db)).toContain("post split1 pinterest:DAbC");

    db.prepare("DELETE FROM saves WHERE id = 'note'").run();
    expect(rows(db)).toEqual(["post split1 pinterest:DAbC"]);
  });

  it("mirrors Keep Separate choices and keeps scan results by scope", () => {
    const db = open();
    syncSeparateRelations(db, [
      { ids: ["b", "a"], relation: "near" },
      { ids: ["c", "c"], relation: "exact" },
    ]);
    expect(separateRelations(db)).toEqual([
      { ids: ["a", "b"], relation: "near" },
    ]);
    syncSeparateRelations(db, []);
    expect(separateRelations(db)).toEqual([]);

    recordDuplicatePairs(db, [
      { ids: ["a", "b"], relation: "exact" },
      { ids: ["d", "c"], relation: "near" },
    ]);
    recordDuplicatePairs(
      db,
      [{ ids: ["a", "e"], relation: "related" }],
      new Set(["a"]),
    );
    expect(rows(db)).toEqual(["duplicate a e related", "duplicate c d near"]);
    recordDuplicatePairs(db, []);
    expect(rows(db)).toEqual([]);
  });

  it("drops a deleted Save's scan pairs but keeps the Keep Separate record", () => {
    const db = open();
    insert(db, "a");
    insert(db, "b");
    recordDuplicatePairs(db, [{ ids: ["a", "b"], relation: "exact" }]);
    syncSeparateRelations(db, [{ ids: ["a", "b"], relation: "near" }]);
    db.prepare("DELETE FROM saves WHERE id = 'b'").run();
    expect(rows(db)).toEqual(["separate a b near"]);
  });

  it("scans Duplicates with the Keep Separate pairs it holds, and keeps what it finds", () => {
    const db = open();
    const file = {
      path: "a.png",
      kind: "image",
      sha256: "f".repeat(64),
      size: 10,
    };
    insert(db, "one", { files: [file] });
    insert(db, "two", { files: [file] });
    const scan = () =>
      scanDuplicatesIn(db, { classifyUrl: () => null, semantic: false });

    expect(scan().pairs.map((pair) => pair.ids)).toEqual([["one", "two"]]);
    expect(rows(db)).toEqual(["duplicate one two exact"]);

    syncSeparateRelations(db, [{ ids: ["two", "one"], relation: "exact" }]);
    expect(scan().pairs).toEqual([]);
    expect(rows(db)).toEqual(["separate one two exact"]);
  });
});

function walk(
  db: Database.Database,
  seeds: Array<string>,
  options: WalkOptions = {},
) {
  return walkRelations(db, seeds, options).map(
    (step) => `${step.depth} ${step.link} ${step.from}>${step.id}`,
  );
}

function split(sourceId: string): SaveInput {
  return {
    source: "instagram",
    rawSlim: { capture: {}, split: { sourceId, media: [0] } },
  };
}

describe.skipIf(!nativeSqliteAvailable())("walking relations", () => {
  it("reaches each related Save once, nearest and newest first", () => {
    const db = open();
    insert(db, "note", { description: "[Q](pond://item/quoter)", savedAt: 1 });
    insert(db, "quoter", {
      source: "twitter",
      sourceId: "100",
      savedAt: 2,
      rawJson: tweet("100", {
        quoted: tweet("200").capture,
        card: { url: "https://example.com/post" },
      }),
    });
    insert(db, "other-quoter", {
      source: "twitter",
      sourceId: "101",
      savedAt: 3,
      rawJson: tweet("101", { quoted: tweet("200").capture }),
    });
    insert(db, "quoted", { source: "twitter", sourceId: "200", savedAt: 4 });
    insert(db, "article", { url: "https://example.com/post", savedAt: 5 });
    insert(db, "same-card", {
      savedAt: 6,
      rawJson: tweet("102", { card: { url: "https://example.com/post" } }),
    });
    insert(db, "copy", { savedAt: 7 });
    recordDuplicatePairs(db, [{ ids: ["copy", "quoter"], relation: "near" }]);

    expect(walk(db, ["quoter"])).toEqual([
      "1 duplicate quoter>copy",
      "1 co-links quoter>same-card",
      "1 links-to quoter>article",
      "1 quotes quoter>quoted",
      "1 co-quotes quoter>other-quoter",
      "1 mentioned-by quoter>note",
    ]);
    expect(walk(db, ["quoted"])).toEqual([
      "1 quoted-by quoted>other-quoter",
      "1 quoted-by quoted>quoter",
    ]);
    expect(walk(db, ["article"])).toEqual([
      "1 linked-by article>same-card",
      "1 linked-by article>quoter",
    ]);
    expect(
      walk(db, ["note"], { depth: 2, links: ["mentions", "quotes"] }),
    ).toEqual(["1 mentions note>quoter", "2 quotes quoter>quoted"]);
    expect(walk(db, ["quoter"], { limit: 2 })).toHaveLength(2);
    expect(walk(db, ["quoter"], { links: [] })).toEqual([]);
  });

  it("walks Split Posts, and never lists or walks through Saves in Trash", () => {
    const db = open();
    insert(db, "one", {
      ...split("P"),
      description: "[x](pond://item/linked)",
    });
    insert(db, "two", split("P"));
    insert(db, "trashed", split("P"));
    insert(db, "other-post", split("Q"));
    insert(db, "linked");
    insert(db, "behind-trash", { description: "[t](pond://item/trashed)" });
    db.prepare("UPDATE saves SET deleted_at = 1 WHERE id = 'trashed'").run();

    expect(walk(db, ["two"], { depth: 3 })).toEqual([
      "1 split two>one",
      "2 mentions one>linked",
    ]);
  });
});
