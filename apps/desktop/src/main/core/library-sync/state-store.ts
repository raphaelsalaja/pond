import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { EntrySchema, versionId } from "@pond/sync";
import type { Entry, LocalRecord, StateStore } from "@pond/sync";
import Database from "better-sqlite3";
import { z } from "zod";

const HeadsSchema = z.array(z.string());

const RecordRowSchema = z.object({
  size: z.number(),
  mtime: z.number(),
  sha: z.string(),
  deleted: z.number(),
  heads: z.string(),
});

const ValueRowSchema = z.object({ value: z.string() });
const BodyRowSchema = z.object({ body: z.string() });
const HeadsRowSchema = z.object({ heads: z.string() });
const SeqRowSchema = z.object({ seq: z.number() });
const PathRowSchema = z.object({ path: z.string() });

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS records (
  path TEXT PRIMARY KEY,
  size INTEGER NOT NULL,
  mtime REAL NOT NULL,
  sha TEXT NOT NULL,
  deleted INTEGER NOT NULL,
  heads TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, body TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS heads (path TEXT PRIMARY KEY, heads TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS cursors (device TEXT PRIMARY KEY, seq INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS chunks (id TEXT PRIMARY KEY) WITHOUT ROWID;
`;

const paths = (rows: Array<unknown>) =>
  rows.map((row) => PathRowSchema.parse(row).path);

export interface SqliteStateStore extends StateStore {
  close(): void;
}

/** What Library sync knows about this device's files and every device's versions, kept in one SQLite file per Library. */
export function openSqliteStateStore(file: string): SqliteStateStore {
  if (file !== ":memory:") mkdirSync(dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.exec(SCHEMA);

  const statements = {
    getMeta: db.prepare("SELECT value FROM meta WHERE key = ?"),
    setMeta: db.prepare(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    ),
    getRecord: db.prepare(
      "SELECT size, mtime, sha, deleted, heads FROM records WHERE path = ?",
    ),
    setRecord: db.prepare(
      `INSERT INTO records (path, size, mtime, sha, deleted, heads) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime,
       sha = excluded.sha, deleted = excluded.deleted, heads = excluded.heads`,
    ),
    recordPaths: db.prepare("SELECT path FROM records"),
    getEntry: db.prepare("SELECT body FROM entries WHERE id = ?"),
    putEntry: db.prepare(
      "INSERT INTO entries (id, body) VALUES (?, ?) ON CONFLICT(id) DO NOTHING",
    ),
    getHeads: db.prepare("SELECT heads FROM heads WHERE path = ?"),
    setHeads: db.prepare(
      "INSERT INTO heads (path, heads) VALUES (?, ?) ON CONFLICT(path) DO UPDATE SET heads = excluded.heads",
    ),
    headPaths: db.prepare("SELECT path FROM heads"),
    conflictedPaths: db.prepare(
      "SELECT path FROM heads WHERE json_array_length(heads) > 1",
    ),
    pathsWithTagIds: db.prepare(
      `SELECT h.path FROM heads h
       JOIN entries e ON e.id = json_extract(h.heads, '$[0]')
       WHERE json_array_length(h.heads) = 1
       AND (h.path GLOB 'items/*.info/info.json' OR h.path GLOB 'trash/*.info/info.json')
       AND EXISTS (
         SELECT 1 FROM json_each(e.body, '$.tagRefs') AS tag
         WHERE json_extract(tag.value, '$.id') IN (SELECT value FROM json_each(?))
       )`,
    ),
    getCursor: db.prepare("SELECT seq FROM cursors WHERE device = ?"),
    setCursor: db.prepare(
      "INSERT INTO cursors (device, seq) VALUES (?, ?) ON CONFLICT(device) DO UPDATE SET seq = excluded.seq",
    ),
    hasChunk: db.prepare("SELECT 1 FROM chunks WHERE id = ?"),
    addChunk: db.prepare("INSERT OR IGNORE INTO chunks (id) VALUES (?)"),
  };

  return {
    getMeta(key) {
      const row = ValueRowSchema.safeParse(statements.getMeta.get(key));
      return row.success ? row.data.value : null;
    },
    setMeta(key, value) {
      statements.setMeta.run(key, value);
    },
    getRecord(path): LocalRecord | null {
      const row = RecordRowSchema.safeParse(statements.getRecord.get(path));
      if (!row.success) return null;
      return {
        size: row.data.size,
        mtimeMs: row.data.mtime,
        sha256: row.data.sha,
        deleted: row.data.deleted === 1,
        heads: HeadsSchema.parse(JSON.parse(row.data.heads)),
      };
    },
    setRecord(path, record) {
      statements.setRecord.run(
        path,
        record.size,
        record.mtimeMs,
        record.sha256,
        record.deleted ? 1 : 0,
        JSON.stringify(record.heads),
      );
    },
    recordPaths: () => paths(statements.recordPaths.all()),
    getEntry(id): Entry | null {
      const row = BodyRowSchema.safeParse(statements.getEntry.get(id));
      return row.success ? EntrySchema.parse(JSON.parse(row.data.body)) : null;
    },
    putEntry(entry) {
      statements.putEntry.run(versionId(entry.version), JSON.stringify(entry));
    },
    getHeads(path) {
      const row = HeadsRowSchema.safeParse(statements.getHeads.get(path));
      return row.success ? HeadsSchema.parse(JSON.parse(row.data.heads)) : [];
    },
    setHeads(path, heads) {
      statements.setHeads.run(path, JSON.stringify(heads));
    },
    headPaths: () => paths(statements.headPaths.all()),
    conflictedPaths: () => paths(statements.conflictedPaths.all()),
    pathsWithTagIds: (ids) =>
      paths(statements.pathsWithTagIds.all(JSON.stringify(ids))),
    getCursor(device) {
      const row = SeqRowSchema.safeParse(statements.getCursor.get(device));
      return row.success ? row.data.seq : 0;
    },
    setCursor(device, seq) {
      statements.setCursor.run(device, seq);
    },
    hasChunk: (id) => statements.hasChunk.get(id) !== undefined,
    addChunk(id) {
      statements.addChunk.run(id);
    },
    transaction: (run) => db.transaction(run)(),
    close: () => db.close(),
  };
}
