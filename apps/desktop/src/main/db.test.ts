import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { reclaimFreePages } from "./database/vacuum";
import { initializePondSchema } from "./db";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())(
  "Pond database initialization",
  () => {
    it("initializes a fresh library before installing the vector delete trigger", () => {
      const db = new Database(":memory:");
      try {
        expect(initializePondSchema(db)).toBe(true);
        expect(
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'saves_vec_ad'",
            )
            .get(),
        ).toEqual({ name: "saves_vec_ad" });
        db.prepare(
          "INSERT INTO saves (id, source, source_id, url) VALUES (?, ?, ?, ?)",
        ).run("first", "web", "first", "https://example.com");
        expect(() =>
          db.prepare("DELETE FROM saves WHERE id = ?").run("first"),
        ).not.toThrow();
      } finally {
        db.close();
      }
    });

    it("preserves saved rows when initialized again", () => {
      const db = new Database(":memory:");
      try {
        initializePondSchema(db);
        db.prepare(
          "INSERT INTO saves (id, source, source_id, url) VALUES (?, ?, ?, ?)",
        ).run("kept", "web", "kept", "https://example.com");
        expect(initializePondSchema(db)).toBe(true);
        expect(db.prepare("SELECT id FROM saves").all()).toEqual([
          { id: "kept" },
        ]);
      } finally {
        db.close();
      }
    });

    it("opens a usable library without vector tables when the extension is unavailable", () => {
      const db = new Database(":memory:");
      try {
        expect(initializePondSchema(db, () => false)).toBe(false);
        expect(
          db
            .prepare(
              "SELECT name FROM sqlite_master WHERE name IN ('vec_meta', 'saves_vec_ad')",
            )
            .all(),
        ).toEqual([]);
        db.prepare(
          "INSERT INTO saves (id, source, source_id, url) VALUES (?, ?, ?, ?)",
        ).run("lexical", "web", "lexical", "https://example.com");
        expect(db.prepare("SELECT id FROM saves").all()).toEqual([
          { id: "lexical" },
        ]);
      } finally {
        db.close();
      }
    });
  },
);

function withIndex(run: (db: Database.Database, file: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), "pond-vacuum-"));
  const file = join(dir, "index.db");
  const db = new Database(file);
  try {
    db.pragma("journal_mode = WAL");
    db.exec("CREATE TABLE rows (id INTEGER PRIMARY KEY, body TEXT)");
    const insert = db.prepare("INSERT INTO rows (body) VALUES (?)");
    db.transaction(() => {
      for (let i = 0; i < 400; i += 1) insert.run("x".repeat(2000));
    })();
    db.pragma("wal_checkpoint(TRUNCATE)");
    run(db, file);
  } finally {
    db.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe.skipIf(!nativeSqliteAvailable())("Pond index compaction", () => {
  const thresholds = { minFreeBytes: 64 * 1024, minFreeRatio: 0.25 };

  it("compacts an index that is mostly free pages and keeps its rows", () => {
    withIndex((db, file) => {
      db.exec("DELETE FROM rows WHERE id > 40");
      db.pragma("wal_checkpoint(TRUNCATE)");
      const before = statSync(file).size;

      expect(reclaimFreePages(db, thresholds)).toBeGreaterThan(0);

      expect(statSync(file).size).toBeLessThan(before / 2);
      expect(db.prepare("SELECT count(*) AS n FROM rows").get()).toEqual({
        n: 40,
      });
      expect(db.pragma("temp_store", { simple: true })).toBe(0);
    });
  });

  it("leaves an index with few free pages alone", () => {
    withIndex((db, file) => {
      db.exec("DELETE FROM rows WHERE id > 380");
      db.pragma("wal_checkpoint(TRUNCATE)");
      const before = statSync(file).size;

      expect(reclaimFreePages(db, thresholds)).toBe(0);

      expect(statSync(file).size).toBe(before);
    });
  });
});
