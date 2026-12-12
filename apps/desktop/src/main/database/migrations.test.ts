import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { deletedSourceIds } from "@pond/schema/db";
import { buildWhere } from "@pond/schema/filters";
import Database from "better-sqlite3";
import { is } from "drizzle-orm";
import { drizzle } from "drizzle-orm/better-sqlite3";
import {
  getTableConfig,
  SQLiteSyncDialect,
  SQLiteTable,
} from "drizzle-orm/sqlite-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { openSqlite } from "./client";
import { migratePond } from "./migrations";
import { libraryTables } from "./tables";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

describe.skipIf(!nativeSqliteAvailable())("pond database migrations", () => {
  it("creates portable sensitive-content columns", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const columns = new Map(
        db
          .prepare("pragma table_info(saves)")
          .all()
          .map((row) => {
            const column = z
              .object({ name: z.string(), type: z.string() })
              .parse(row);
            return [column.name, column.type] as const;
          }),
      );
      expect(columns.get("sensitive_score")).toBe("REAL");
      expect(columns.get("sensitive_model")).toBe("TEXT");
    } finally {
      db.close();
    }
  });

  it("creates folder metadata separately from folder rows", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const columns = db
        .prepare("pragma table_info(folder_metadata)")
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name);
      expect(columns).toEqual(["folder_id", "description", "external_link"]);
      const folderColumns = db
        .prepare("pragma table_info(folders)")
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name);
      expect(folderColumns).not.toContain("description");
      expect(folderColumns).not.toContain("external_link");
    } finally {
      db.close();
    }
  });

  it("creates every column the Drizzle schema declares", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      for (const table of Object.values(libraryTables)) {
        if (!is(table, SQLiteTable)) {
          continue;
        }
        const config = getTableConfig(table);
        const present = db
          .prepare(`pragma table_info(${config.name})`)
          .all()
          .map((row) => z.object({ name: z.string() }).parse(row).name);
        if (present.length === 0) continue;
        expect(present, config.name).toEqual(
          expect.arrayContaining(config.columns.map((column) => column.name)),
        );
      }
    } finally {
      db.close();
    }
  });

  it("adds imported_from to an existing index and fills it from legacy source ids", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      db.exec("ALTER TABLE saves DROP COLUMN imported_from");
      const insert = db.prepare(
        "INSERT INTO saves (id, source, source_id, url) VALUES (?, ?, ?, ?)",
      );
      insert.run("eagle", "local", "eagle:ABC", "pond:local/eagle");
      insert.run("file", "local", "mymind-file:hash", "pond:local/file");
      insert.run("auto", "local", "auto:hash", "pond:local/auto");
      insert.run("own", "local", "own", "pond:local/own");
      insert.run("tweet", "twitter", "eagle:1", "https://x.com/a/status/1");

      migratePond(db);
      const origins = Object.fromEntries(
        db
          .prepare("SELECT id, imported_from FROM saves ORDER BY id")
          .all()
          .map((row) => {
            const parsed = z
              .object({ id: z.string(), imported_from: z.string().nullable() })
              .parse(row);
            return [parsed.id, parsed.imported_from];
          }),
      );
      expect(origins).toEqual({
        auto: "watched-folder",
        eagle: "eagle",
        file: "mymind",
        own: null,
        tweet: null,
      });
    } finally {
      db.close();
    }
  });

  it("adds favorite to an existing index as off for every save", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      db.exec("ALTER TABLE saves DROP COLUMN favorite");
      db.prepare(
        "INSERT INTO saves (id, source, source_id, url) VALUES (?, ?, ?, ?)",
      ).run("a", "twitter", "1", "https://x.com/a/status/1");

      migratePond(db);
      expect(db.prepare("SELECT id, favorite FROM saves").all()).toEqual([
        { id: "a", favorite: 0 },
      ]);
    } finally {
      db.close();
    }
  });

  it("adds embedding_input to an existing index with no input recorded, so every vector is rebuilt once", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      db.exec("ALTER TABLE saves DROP COLUMN embedding_input");
      db.prepare(
        "INSERT INTO saves (id, source, source_id, url, embedding_model) VALUES (?, ?, ?, ?, ?)",
      ).run("a", "twitter", "1", "https://x.com/a/status/1", "text-model");

      migratePond(db);
      expect(
        db
          .prepare("SELECT id, embedding_model, embedding_input FROM saves")
          .all(),
      ).toEqual([
        { id: "a", embedding_model: "text-model", embedding_input: null },
      ]);
    } finally {
      db.close();
    }
  });

  it("keeps source ids that were deleted after the save row is gone", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const columns = db
        .prepare("pragma table_info(deleted_source_ids)")
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name);
      expect(columns).toEqual(["source", "source_id", "incomplete"]);
      const insert = db.prepare(
        "INSERT OR IGNORE INTO deleted_source_ids (source, source_id) VALUES (?, ?)",
      );
      insert.run("twitter", "100");
      insert.run("twitter", "100");
      expect(
        db.prepare("SELECT source_id FROM deleted_source_ids").all(),
      ).toEqual([{ source_id: "100" }]);
      const orm = drizzle(db, { schema: libraryTables });
      const again = { source: "twitter" as const, sourceId: "100" };
      orm.insert(deletedSourceIds).values(again).onConflictDoNothing().run();
      expect(
        db.prepare("SELECT source_id FROM deleted_source_ids").all(),
      ).toEqual([{ source_id: "100" }]);
    } finally {
      db.close();
    }
  });

  it("keeps tombstones from before the incomplete flag complete", () => {
    const db = new Database(":memory:");
    try {
      db.exec(`
        CREATE TABLE deleted_source_ids (
          source TEXT NOT NULL,
          source_id TEXT NOT NULL,
          PRIMARY KEY (source, source_id)
        );
        INSERT INTO deleted_source_ids (source, source_id) VALUES ('twitter', '100');
      `);
      migratePond(db);
      migratePond(db);
      expect(
        db
          .prepare("SELECT source_id, incomplete FROM deleted_source_ids")
          .all(),
      ).toEqual([{ source_id: "100", incomplete: 0 }]);
    } finally {
      db.close();
    }
  });

  it("indexes split posts so post lookups skip a full scan", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const where = buildWhere({
        combinator: "and",
        rules: [{ field: "post", operator: "eq", value: "instagram:DAbC" }],
      });
      if (!where) throw new Error("Expected a post predicate");
      const compiled = new SQLiteSyncDialect().sqlToQuery(where);
      const plan = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT id FROM saves WHERE ${compiled.sql}`,
        )
        .all(...compiled.params)
        .map((row) => z.object({ detail: z.string() }).parse(row).detail);
      expect(plan.join("\n")).toContain("saves_split_post_idx");
    } finally {
      db.close();
    }
  });

  it("checks a Save's tasks by status without scanning every task in that status", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      /** Older indexes have the save-only index, which leaves the planner free to scan by status. */
      db.exec("CREATE INDEX tasks_save_idx ON tasks(save_id)");
      migratePond(db);
      const plan = db
        .prepare(
          `EXPLAIN QUERY PLAN SELECT id FROM saves WHERE status = ?
            AND EXISTS (SELECT 1 FROM tasks WHERE tasks.save_id = saves.id AND tasks.status IN (?))`,
        )
        .all("ingesting", "done")
        .map((row) => z.object({ detail: z.string() }).parse(row).detail);
      expect(plan.join("\n")).toContain(
        "tasks_save_status_idx (save_id=? AND status=?)",
      );
      const indexes = db
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'tasks'",
        )
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name);
      expect(indexes).not.toContain("tasks_save_idx");
    } finally {
      db.close();
    }
  });

  it("rebuilds search rows on Save rowids so edits and deletes touch one row", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      const insert = db.prepare(
        "INSERT INTO saves (id, source, source_id, url, title) VALUES (?, 'web', ?, 'https://example.com/', ?)",
      );
      insert.run("a", "a", "alpha");
      insert.run("b", "b", "bravo");
      /** An older index: id-keyed triggers and search rows with their own rowids. */
      db.exec(`
        DROP TRIGGER saves_ai; DROP TRIGGER saves_ad; DROP TRIGGER saves_au;
        DELETE FROM saves_fts;
        INSERT INTO saves_fts(rowid, id, title) VALUES (10, 'b', 'bravo'), (11, 'a', 'alpha');
        CREATE TRIGGER saves_ad AFTER DELETE ON saves BEGIN
          DELETE FROM saves_fts WHERE id = old.id;
        END;
      `);

      migratePond(db);
      migratePond(db);

      const rows = (sql: string) =>
        db
          .prepare(sql)
          .all()
          .map((row) => z.object({ id: z.string() }).parse(row).id);
      expect(
        rows(
          "SELECT saves.id FROM saves JOIN saves_fts ON saves_fts.rowid = saves.rowid AND saves_fts.id = saves.id ORDER BY saves.id",
        ),
      ).toEqual(["a", "b"]);
      db.prepare("UPDATE saves SET title = 'charlie' WHERE id = 'a'").run();
      db.prepare("DELETE FROM saves WHERE id = 'b'").run();
      expect(
        rows("SELECT id FROM saves_fts WHERE saves_fts MATCH 'charlie'"),
      ).toEqual(["a"]);
      expect(
        rows("SELECT id FROM saves_fts WHERE saves_fts MATCH 'alpha OR bravo'"),
      ).toEqual([]);
      expect(rows("SELECT id FROM saves_fts")).toEqual(["a"]);
    } finally {
      db.close();
    }
  });

  it("adds document text to an index built before it existed", () => {
    const db = new Database(":memory:");
    try {
      migratePond(db);
      db.prepare(
        "INSERT INTO saves (id, source, source_id, url, title) VALUES ('a', 'web', 'a', 'https://example.com/', 'alpha')",
      ).run();
      /** The search table and triggers as they were before document text. */
      db.exec(`
        DROP TRIGGER saves_ai; DROP TRIGGER saves_ad; DROP TRIGGER saves_au;
        DROP TRIGGER save_document_text_ai; DROP TRIGGER save_document_text_au; DROP TRIGGER save_document_text_ad;
        DROP TABLE saves_fts;
        DROP TABLE save_document_text;
        CREATE VIRTUAL TABLE saves_fts USING fts5(id UNINDEXED, title, description, author, tag_names, caption, ocr_text, transcript, notes, url);
        INSERT INTO saves_fts(rowid, id, title) SELECT rowid, id, title FROM saves;
        CREATE TRIGGER saves_ad AFTER DELETE ON saves BEGIN
          DELETE FROM saves_fts WHERE rowid = old.rowid AND id = old.id;
        END;
      `);

      migratePond(db);
      db.prepare(
        "INSERT INTO save_document_text (save_id, source, version, status, body, updated_at) VALUES ('a', 's', 1, 'ok', 'zeppelin manual', 0)",
      ).run();

      const match = (query: string) =>
        db
          .prepare("SELECT id FROM saves_fts WHERE saves_fts MATCH ?")
          .all(query)
          .map((row) => z.object({ id: z.string() }).parse(row).id);
      expect(match("alpha")).toEqual(["a"]);
      expect(match("document_text : zeppelin")).toEqual(["a"]);
      db.prepare("DELETE FROM save_document_text WHERE save_id = 'a'").run();
      expect(match("zeppelin")).toEqual([]);
      expect(match("alpha")).toEqual(["a"]);
    } finally {
      db.close();
    }
  });

  describe("on a library file", () => {
    let root = "";
    let created: Database.Database | null = null;

    beforeAll(() => {
      root = mkdtempSync(join(tmpdir(), "pond-migration-"));
      /** Opened as the app opens it: the default rollback journal syncs after every DDL statement, which took over 10s on Windows runners. */
      created = openSqlite(join(root, "index.db"));
      migratePond(created);
    });

    afterAll(() => {
      created?.close();
      rmSync(root, { recursive: true, force: true });
    });

    it("creates scheduler indexes and reruns without changes", () => {
      const db = created;
      if (!db) {
        throw new Error("Expected a migrated library file");
      }
      const schemaSql = () =>
        db.prepare("SELECT name, sql FROM sqlite_master ORDER BY name").all();
      const before = schemaSql();
      migratePond(db);
      expect(schemaSql()).toEqual(before);

      const indexes = db
        .prepare("PRAGMA index_list(tasks)")
        .all()
        .map((row) => z.object({ name: z.string() }).parse(row).name);
      expect(indexes).toEqual(
        expect.arrayContaining([
          "tasks_claim_idx",
          "tasks_generation_idx",
          "tasks_running_lease_idx",
          "tasks_source_op_idx",
        ]),
      );
      expect(
        db
          .prepare("PRAGMA index_list(saves)")
          .all()
          .map((row) => z.object({ name: z.string() }).parse(row).name),
      ).toContain("saves_split_post_idx");
    });
  });
});
