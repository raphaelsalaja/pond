import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import type Database from "better-sqlite3";
import { z } from "zod";
import { ExcerptSchema } from "../../../shared/excerpt-contracts";
import type { Excerpt, ExcerptIssue } from "../../../shared/excerpt-contracts";
import { isLibrarySidecar } from "../../lib/library-sidecars";
import { EXCERPTS_DIR, excerptFileName, parseExcerptFile } from "./format";
import type { ExcerptParse } from "./format";

/**
 * The index of `excerpts/`. Every row comes from a file, so dropping these
 * tables loses nothing: the next reconcile reads them back from disk.
 */
export function ensureExcerptTables(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS excerpts (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      source_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      captured_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      body TEXT NOT NULL,
      comments TEXT NOT NULL DEFAULT '',
      data TEXT NOT NULL,
      mtime_ms INTEGER NOT NULL,
      ctime_ms INTEGER NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      embedding_model TEXT
    );
    CREATE INDEX IF NOT EXISTS excerpts_source_idx ON excerpts(source_id, captured_at);

    CREATE TABLE IF NOT EXISTS excerpt_issues (
      path TEXT PRIMARY KEY,
      reason TEXT NOT NULL,
      message TEXT NOT NULL,
      mtime_ms INTEGER NOT NULL,
      ctime_ms INTEGER NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS excerpts_fts USING fts5(
      id UNINDEXED,
      source_id UNINDEXED,
      body,
      comments,
      tokenize = 'porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS excerpts_ai AFTER INSERT ON excerpts BEGIN
      INSERT INTO excerpts_fts(rowid, id, source_id, body, comments)
        VALUES (new.rowid, new.id, new.source_id, new.body, new.comments);
    END;
    CREATE TRIGGER IF NOT EXISTS excerpts_ad AFTER DELETE ON excerpts BEGIN
      DELETE FROM excerpts_fts WHERE rowid = old.rowid;
    END;
    CREATE TRIGGER IF NOT EXISTS excerpts_au
    AFTER UPDATE OF body, comments, source_id ON excerpts BEGIN
      DELETE FROM excerpts_fts WHERE rowid = old.rowid;
      INSERT INTO excerpts_fts(rowid, id, source_id, body, comments)
        VALUES (new.rowid, new.id, new.source_id, new.body, new.comments);
    END;
  `);
}

interface Fingerprint {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
}

/** Every `.md` file directly in `excerpts/`. Each Excerpt's images sit in a folder beside it, which is skipped. */
async function listExcerptFiles(root: string): Promise<Array<string>> {
  const entries = await readdir(join(root, EXCERPTS_DIR), {
    withFileTypes: true,
  }).catch((cause: unknown) => {
    if (
      cause instanceof Error &&
      "code" in cause &&
      (cause.code === "ENOENT" || cause.code === "ENOTDIR")
    ) {
      return [];
    }
    throw cause;
  });
  return entries
    .filter(
      (entry) =>
        entry.isFile() &&
        !entry.name.startsWith(".") &&
        !isLibrarySidecar(entry.name) &&
        entry.name.endsWith(".md"),
    )
    .map((entry) => entry.name)
    .sort();
}

const StampRowSchema = z.object({
  path: z.string(),
  mtime_ms: z.number(),
  ctime_ms: z.number(),
  size: z.number(),
  sha256: z.string(),
});
type StampRow = z.infer<typeof StampRowSchema>;

/** Sync tools keep the sender's mtime, so ctime and size have to match too before a file counts as unchanged. */
function sameFingerprint(row: StampRow, stamp: Fingerprint): boolean {
  return (
    row.mtime_ms === Math.trunc(stamp.mtimeMs) &&
    row.ctime_ms === Math.trunc(stamp.ctimeMs) &&
    row.size === stamp.size
  );
}

export interface ExcerptReconcileReport {
  indexed: number;
  removed: number;
  total: number;
  issues: Array<ExcerptIssue>;
}

/** The text search reads for an Excerpt's comments. */
function commentText(excerpt: Excerpt): string {
  return excerpt.comments.map((comment) => comment.text).join("\n\n");
}

function writeRow(
  sqlite: Database.Database,
  path: string,
  excerpt: Excerpt,
  stamp: Fingerprint,
  sha256: string,
): void {
  sqlite
    .prepare("DELETE FROM excerpts WHERE path = ? AND id != ?")
    .run(path, excerpt.id);
  sqlite.prepare("DELETE FROM excerpt_issues WHERE path = ?").run(path);
  sqlite
    .prepare(
      `INSERT INTO excerpts (
        id, path, source_id, kind, captured_at, updated_at, body, comments, data,
        mtime_ms, ctime_ms, size, sha256, embedding_model
      ) VALUES (
        @id, @path, @source, @kind, @capturedAt, @updatedAt, @body, @comments, @data,
        @mtimeMs, @ctimeMs, @size, @sha256, NULL
      )
      ON CONFLICT(id) DO UPDATE SET
        path = excluded.path, source_id = excluded.source_id, kind = excluded.kind,
        captured_at = excluded.captured_at, updated_at = excluded.updated_at,
        body = excluded.body, comments = excluded.comments, data = excluded.data,
        mtime_ms = excluded.mtime_ms, ctime_ms = excluded.ctime_ms, size = excluded.size,
        embedding_model = CASE WHEN excerpts.sha256 = excluded.sha256
          THEN excerpts.embedding_model ELSE NULL END,
        sha256 = excluded.sha256`,
    )
    .run({
      id: excerpt.id,
      path,
      source: excerpt.source,
      kind: excerpt.kind,
      capturedAt: excerpt.capturedAt,
      updatedAt: excerpt.updatedAt,
      body: excerpt.body,
      comments: commentText(excerpt),
      data: JSON.stringify(excerpt),
      mtimeMs: Math.trunc(stamp.mtimeMs),
      ctimeMs: Math.trunc(stamp.ctimeMs),
      size: stamp.size,
      sha256,
    });
}

function writeIssue(
  sqlite: Database.Database,
  issue: ExcerptIssue,
  stamp: Fingerprint,
  sha256: string,
): void {
  sqlite.prepare("DELETE FROM excerpts WHERE path = ?").run(issue.path);
  sqlite
    .prepare(
      `INSERT INTO excerpt_issues (path, reason, message, mtime_ms, ctime_ms, size, sha256)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(path) DO UPDATE SET
         reason = excluded.reason, message = excluded.message,
         mtime_ms = excluded.mtime_ms, ctime_ms = excluded.ctime_ms,
         size = excluded.size, sha256 = excluded.sha256`,
    )
    .run(
      issue.path,
      issue.reason,
      issue.message,
      Math.trunc(stamp.mtimeMs),
      Math.trunc(stamp.ctimeMs),
      stamp.size,
      sha256,
    );
}

type Read =
  | { kind: "touch"; path: string; stamp: Fingerprint; table: string }
  | {
      kind: "parsed";
      path: string;
      stamp: Fingerprint;
      sha256: string;
      parsed: ExcerptParse;
    };

/**
 * Brings the index in line with `excerpts/`. An unchanged file is skipped, a
 * changed or new one is read and re-indexed, and a row whose file is gone is
 * dropped. A file whose name isn't its id, such as a copy Finder made, is
 * reported and never indexed, so one id always means one file.
 */
export async function reconcileExcerpts(
  sqlite: Database.Database,
  root: string,
): Promise<ExcerptReconcileReport> {
  const paths = await listExcerptFiles(root);
  const onDisk = new Set(paths);
  const rows = new Map(
    z
      .array(StampRowSchema)
      .parse(
        sqlite
          .prepare(
            "SELECT path, mtime_ms, ctime_ms, size, sha256 FROM excerpts",
          )
          .all(),
      )
      .map((row) => [row.path, row]),
  );
  const issues = new Map(
    z
      .array(StampRowSchema)
      .parse(
        sqlite
          .prepare(
            "SELECT path, mtime_ms, ctime_ms, size, sha256 FROM excerpt_issues",
          )
          .all(),
      )
      .map((row) => [row.path, row]),
  );

  const reads: Array<Read> = [];
  for (const path of paths) {
    const absolute = join(root, EXCERPTS_DIR, path);
    const stamp = await stat(absolute).catch(() => null);
    if (!stamp) continue;
    const known = rows.get(path) ?? issues.get(path);
    if (known && sameFingerprint(known, stamp)) continue;
    const bytes = await readFile(absolute).catch(() => null);
    if (!bytes) continue;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (known?.sha256 === sha256) {
      const table = rows.has(path) ? "excerpts" : "excerpt_issues";
      reads.push({ kind: "touch", path, stamp, table });
      continue;
    }
    reads.push({
      kind: "parsed",
      path,
      stamp,
      sha256,
      parsed: parseExcerptFile(bytes.toString("utf8")),
    });
  }

  let removed = 0;
  let indexed = 0;
  sqlite.transaction(() => {
    for (const path of rows.keys()) {
      if (onDisk.has(path)) continue;
      sqlite.prepare("DELETE FROM excerpts WHERE path = ?").run(path);
      removed += 1;
    }
    for (const path of issues.keys()) {
      if (!onDisk.has(path)) {
        sqlite.prepare("DELETE FROM excerpt_issues WHERE path = ?").run(path);
      }
    }
    for (const read of reads) {
      const { path, stamp } = read;
      if (read.kind === "touch") {
        sqlite
          .prepare(
            `UPDATE ${read.table} SET mtime_ms = ?, ctime_ms = ?, size = ? WHERE path = ?`,
          )
          .run(
            Math.trunc(stamp.mtimeMs),
            Math.trunc(stamp.ctimeMs),
            stamp.size,
            path,
          );
        continue;
      }
      const { parsed, sha256 } = read;
      if (!parsed.ok) {
        writeIssue(
          sqlite,
          { path, reason: parsed.reason, message: parsed.message },
          stamp,
          sha256,
        );
        continue;
      }
      const expected = excerptFileName(parsed.excerpt.id);
      if (path !== expected) {
        writeIssue(
          sqlite,
          {
            path,
            reason: "duplicate-id",
            message: onDisk.has(expected)
              ? `\`${expected}\` already uses the id \`${parsed.excerpt.id}\`.`
              : `The file name doesn't match its id \`${parsed.excerpt.id}\`. Rename it to \`${expected}\`.`,
          },
          stamp,
          sha256,
        );
        continue;
      }
      writeRow(sqlite, path, parsed.excerpt, stamp, sha256);
      indexed += 1;
    }
  })();

  return {
    indexed,
    removed,
    total: countExcerpts(sqlite),
    issues: listExcerptIssues(sqlite),
  };
}

export function countExcerpts(sqlite: Database.Database): number {
  return z
    .object({ count: z.number() })
    .parse(sqlite.prepare("SELECT count(*) AS count FROM excerpts").get())
    .count;
}

const IssueRowSchema = z.object({
  path: z.string(),
  reason: z.enum(["frontmatter", "fields", "version", "duplicate-id"]),
  message: z.string(),
});

export function listExcerptIssues(
  sqlite: Database.Database,
): Array<ExcerptIssue> {
  return z
    .array(IssueRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT path, reason, message FROM excerpt_issues ORDER BY path",
        )
        .all(),
    );
}

const DataRowSchema = z.object({ data: z.string() });

function excerptFromRow(row: z.infer<typeof DataRowSchema>): Excerpt {
  return ExcerptSchema.parse(JSON.parse(row.data));
}

function excerptRows(rows: ReadonlyArray<unknown>): Array<Excerpt> {
  return z.array(DataRowSchema).parse(rows).map(excerptFromRow);
}

export function getExcerpt(
  sqlite: Database.Database,
  id: string,
): Excerpt | null {
  const row = sqlite.prepare("SELECT data FROM excerpts WHERE id = ?").get(id);
  return row ? (excerptRows([row])[0] ?? null) : null;
}

export function getExcerpts(
  sqlite: Database.Database,
  ids: ReadonlyArray<string>,
): Array<Excerpt> {
  if (ids.length === 0) return [];
  const placeholders = ids.map(() => "?").join(", ");
  return excerptRows(
    sqlite
      .prepare(`SELECT data FROM excerpts WHERE id IN (${placeholders})`)
      .all(...ids),
  );
}

export interface ExcerptListOptions {
  sourceId?: string;
  limit?: number;
  offset?: number;
}

/** Newest first. With `sourceId`, only that Save's Excerpts. */
export function listExcerpts(
  sqlite: Database.Database,
  options: ExcerptListOptions = {},
): Array<Excerpt> {
  const limit = Math.min(Math.max(options.limit ?? 200, 1), 1000);
  const offset = Math.max(options.offset ?? 0, 0);
  const rows = options.sourceId
    ? sqlite
        .prepare(
          "SELECT data FROM excerpts WHERE source_id = ? ORDER BY captured_at DESC, id DESC LIMIT ? OFFSET ?",
        )
        .all(options.sourceId, limit, offset)
    : sqlite
        .prepare(
          "SELECT data FROM excerpts ORDER BY captured_at DESC, id DESC LIMIT ? OFFSET ?",
        )
        .all(limit, offset);
  return excerptRows(rows);
}

/** How many Excerpts each of these Saves has. */
export function countExcerptsBySource(
  sqlite: Database.Database,
  sourceIds: ReadonlyArray<string>,
): Map<string, number> {
  if (sourceIds.length === 0) return new Map();
  const placeholders = sourceIds.map(() => "?").join(", ");
  const rows = z
    .array(z.object({ source_id: z.string(), count: z.number() }))
    .parse(
      sqlite
        .prepare(
          `SELECT source_id, count(*) AS count FROM excerpts WHERE source_id IN (${placeholders}) GROUP BY source_id`,
        )
        .all(...sourceIds),
    );
  return new Map(rows.map((row) => [row.source_id, row.count]));
}
