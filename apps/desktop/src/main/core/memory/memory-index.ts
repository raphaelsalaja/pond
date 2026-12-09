import { createHash } from "node:crypto";
import { readdir, readFile, stat } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { isJsonValue } from "@pond/schema/json";
import type { JsonValue } from "@pond/schema/json";
import type Database from "better-sqlite3";
import { z } from "zod";
import { isLibrarySidecar } from "../../lib/library-sidecars";
import { reciprocalRankFusion } from "../../lib/rank-fusion";
import { toVecBlob } from "../vec-index";
import { MEMORY_DIR, MEMORY_KINDS, parseMemoryFile } from "./format";
import type {
  MemoryIssueReason,
  MemoryKind,
  MemoryParse,
  MemoryUnit,
} from "./format";

const VEC_TABLE = "memory_text_vec";
const VEC_KIND = "memory";

/**
 * The index of `memory/`. Every row comes from a file, so dropping these
 * tables loses nothing: the next reconcile reads them back from disk.
 * `memory_issues` keeps the files Pond couldn't read, with the same
 * fingerprint, so an unchanged broken file isn't read again on every scan.
 */
export function ensureMemoryTables(sqlite: Database.Database): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS memory_units (
      id TEXT PRIMARY KEY,
      path TEXT NOT NULL UNIQUE,
      version INTEGER NOT NULL,
      kind TEXT NOT NULL,
      scope TEXT NOT NULL,
      actor TEXT NOT NULL,
      occurred_at TEXT,
      recorded_at TEXT NOT NULL,
      saves TEXT NOT NULL DEFAULT '[]',
      supersedes TEXT,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      extra TEXT NOT NULL DEFAULT '{}',
      managed INTEGER NOT NULL DEFAULT 1,
      mtime_ms INTEGER NOT NULL,
      ctime_ms INTEGER NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL,
      embedding_model TEXT
    );
    CREATE INDEX IF NOT EXISTS memory_units_scope_idx ON memory_units(scope, kind);

    CREATE TABLE IF NOT EXISTS memory_issues (
      path TEXT PRIMARY KEY,
      reason TEXT NOT NULL,
      message TEXT NOT NULL,
      mtime_ms INTEGER NOT NULL,
      ctime_ms INTEGER NOT NULL,
      size INTEGER NOT NULL,
      sha256 TEXT NOT NULL
    );

    CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
      id UNINDEXED,
      title,
      body,
      scope,
      tokenize = 'porter unicode61'
    );

    CREATE TRIGGER IF NOT EXISTS memory_units_ai AFTER INSERT ON memory_units BEGIN
      INSERT INTO memory_fts(rowid, id, title, body, scope)
        VALUES (new.rowid, new.id, new.title, new.body, new.scope);
    END;
    CREATE TRIGGER IF NOT EXISTS memory_units_ad AFTER DELETE ON memory_units BEGIN
      DELETE FROM memory_fts WHERE rowid = old.rowid;
    END;
    CREATE TRIGGER IF NOT EXISTS memory_units_au
    AFTER UPDATE OF title, body, scope ON memory_units BEGIN
      DELETE FROM memory_fts WHERE rowid = old.rowid;
      INSERT INTO memory_fts(rowid, id, title, body, scope)
        VALUES (new.rowid, new.id, new.title, new.body, new.scope);
    END;
  `);
}

function hasVectorSupport(sqlite: Database.Database): boolean {
  try {
    sqlite.prepare("SELECT vec_version()").get();
    return true;
  } catch {
    return false;
  }
}

const DimRowSchema = z.object({ dimensions: z.number() }).optional();

function vecDimensions(sqlite: Database.Database): number | null {
  try {
    return (
      DimRowSchema.parse(
        sqlite
          .prepare("SELECT dimensions FROM vec_meta WHERE kind = ?")
          .get(VEC_KIND),
      )?.dimensions ?? null
    );
  } catch {
    return null;
  }
}

/** Creates the vector table at the width of the vectors it will hold; a new width starts it over. */
function ensureVecTable(sqlite: Database.Database, dimensions: number): void {
  sqlite.exec(`
    CREATE TABLE IF NOT EXISTS vec_meta (
      kind TEXT PRIMARY KEY,
      dimensions INTEGER NOT NULL
    );
  `);
  if (vecDimensions(sqlite) !== dimensions) {
    sqlite.exec(`DROP TABLE IF EXISTS ${VEC_TABLE}`);
    sqlite.exec("UPDATE memory_units SET embedding_model = NULL");
  }
  sqlite.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS ${VEC_TABLE} USING vec0(
      memory_id TEXT PRIMARY KEY,
      embedding FLOAT[${dimensions}]
    );
    CREATE TRIGGER IF NOT EXISTS memory_units_vec_ad AFTER DELETE ON memory_units BEGIN
      DELETE FROM ${VEC_TABLE} WHERE memory_id = old.id;
    END;
  `);
  sqlite
    .prepare(
      `INSERT INTO vec_meta(kind, dimensions) VALUES (?, ?)
       ON CONFLICT(kind) DO UPDATE SET dimensions = excluded.dimensions`,
    )
    .run(VEC_KIND, dimensions);
}

function vecTableExists(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare("SELECT 1 FROM sqlite_master WHERE name = ?")
      .get(VEC_TABLE) !== undefined
  );
}

interface Fingerprint {
  mtimeMs: number;
  ctimeMs: number;
  size: number;
}

/** Every `.md` file under `memory/`, as `/`-separated paths relative to it, in a stable order. */
async function listMemoryFiles(root: string): Promise<Array<string>> {
  const base = join(root, MEMORY_DIR);
  const found: Array<string> = [];
  const walk = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true }).catch(
      (cause: unknown) => {
        if (
          cause instanceof Error &&
          "code" in cause &&
          (cause.code === "ENOENT" || cause.code === "ENOTDIR")
        ) {
          return [];
        }
        throw cause;
      },
    );
    for (const entry of entries) {
      if (entry.name.startsWith(".") || isLibrarySidecar(entry.name)) continue;
      const path = join(directory, entry.name);
      if (entry.isDirectory()) await walk(path);
      else if (entry.isFile() && /\.md$/i.test(entry.name)) {
        found.push(relative(base, path).split(sep).join("/"));
      }
    }
  };
  await walk(base);
  return found.sort();
}

const StampRowSchema = z.object({
  id: z.string().optional(),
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

export interface MemoryIssue {
  path: string;
  reason: MemoryIssueReason | "duplicate-id";
  message: string;
}

export interface MemoryReconcileReport {
  /** Files read and written into the index. */
  indexed: number;
  /** Rows dropped because their file is gone. */
  removed: number;
  /** Units in the index after the pass. */
  total: number;
  /** Files Pond couldn't index, which stay on disk untouched. */
  issues: Array<MemoryIssue>;
}

function writeUnit(
  sqlite: Database.Database,
  unit: MemoryUnit,
  stamp: Fingerprint,
  sha256: string,
): void {
  sqlite
    .prepare("DELETE FROM memory_units WHERE path = ? AND id != ?")
    .run(unit.path, unit.id);
  sqlite.prepare("DELETE FROM memory_issues WHERE path = ?").run(unit.path);
  const previous = z
    .object({ sha256: z.string() })
    .optional()
    .parse(
      sqlite
        .prepare("SELECT sha256 FROM memory_units WHERE id = ?")
        .get(unit.id),
    );
  if (previous && previous.sha256 !== sha256 && vecTableExists(sqlite)) {
    sqlite.prepare(`DELETE FROM ${VEC_TABLE} WHERE memory_id = ?`).run(unit.id);
  }
  sqlite
    .prepare(
      `INSERT INTO memory_units (
        id, path, version, kind, scope, actor, occurred_at, recorded_at, saves,
        supersedes, title, body, extra, managed, mtime_ms, ctime_ms, size, sha256,
        embedding_model
      ) VALUES (
        @id, @path, @version, @kind, @scope, @actor, @occurredAt, @recordedAt, @saves,
        @supersedes, @title, @body, @extra, @managed, @mtimeMs, @ctimeMs, @size, @sha256,
        NULL
      )
      ON CONFLICT(id) DO UPDATE SET
        path = excluded.path, version = excluded.version, kind = excluded.kind,
        scope = excluded.scope, actor = excluded.actor,
        occurred_at = excluded.occurred_at, recorded_at = excluded.recorded_at,
        saves = excluded.saves, supersedes = excluded.supersedes,
        title = excluded.title, body = excluded.body, extra = excluded.extra,
        managed = excluded.managed, mtime_ms = excluded.mtime_ms,
        ctime_ms = excluded.ctime_ms, size = excluded.size,
        embedding_model = CASE WHEN memory_units.sha256 = excluded.sha256
          THEN memory_units.embedding_model ELSE NULL END,
        sha256 = excluded.sha256`,
    )
    .run({
      id: unit.id,
      path: unit.path,
      version: unit.version,
      kind: unit.kind,
      scope: unit.scope,
      actor: unit.actor,
      occurredAt: unit.occurredAt,
      recordedAt: unit.recordedAt,
      saves: JSON.stringify(unit.saves),
      supersedes: unit.supersedes,
      title: unit.title,
      body: unit.body,
      extra: JSON.stringify(unit.extra),
      managed: unit.managed ? 1 : 0,
      mtimeMs: Math.trunc(stamp.mtimeMs),
      ctimeMs: Math.trunc(stamp.ctimeMs),
      size: stamp.size,
      sha256,
    });
}

function writeIssue(
  sqlite: Database.Database,
  issue: MemoryIssue,
  stamp: Fingerprint,
  sha256: string,
): void {
  sqlite.prepare("DELETE FROM memory_units WHERE path = ?").run(issue.path);
  sqlite
    .prepare(
      `INSERT INTO memory_issues (path, reason, message, mtime_ms, ctime_ms, size, sha256)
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

const IssueRowSchema = z.object({
  path: z.string(),
  reason: z.enum(["frontmatter", "fields", "version", "duplicate-id"]),
  message: z.string(),
});

/**
 * Brings the index in line with `memory/`. A file whose mtime, ctime and size
 * match the index is skipped; a changed or new one is read and re-indexed; a
 * row whose file is gone is dropped. Run on launch, when the Library watcher
 * sees `memory/` change, and after every write, so edits made in another app
 * show up the same way Pond's own do.
 */
export async function reconcileMemory(
  sqlite: Database.Database,
  root: string,
): Promise<MemoryReconcileReport> {
  const paths = await listMemoryFiles(root);
  const onDisk = new Set(paths);
  const units = new Map(
    z
      .array(StampRowSchema)
      .parse(
        sqlite
          .prepare(
            "SELECT id, path, mtime_ms, ctime_ms, size, sha256 FROM memory_units",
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
            "SELECT path, mtime_ms, ctime_ms, size, sha256 FROM memory_issues",
          )
          .all(),
      )
      .map((row) => [row.path, row]),
  );

  /** Files are read first, then the index changes in one transaction, so a scan costs one commit however many files changed. */
  const reads: Array<
    | { kind: "touch"; path: string; stamp: Fingerprint; table: string }
    | {
        kind: "parsed";
        path: string;
        stamp: Fingerprint;
        sha256: string;
        parsed: MemoryParse;
      }
  > = [];
  for (const path of paths) {
    const absolute = join(root, MEMORY_DIR, ...path.split("/"));
    const stamp = await stat(absolute).catch(() => null);
    if (!stamp) continue;
    const known = units.get(path) ?? issues.get(path);
    if (known && sameFingerprint(known, stamp)) continue;
    const bytes = await readFile(absolute).catch(() => null);
    if (!bytes) continue;
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    if (known?.sha256 === sha256) {
      const table = units.has(path) ? "memory_units" : "memory_issues";
      reads.push({ kind: "touch", path, stamp, table });
      continue;
    }
    reads.push({
      kind: "parsed",
      path,
      stamp,
      sha256,
      parsed: parseMemoryFile(path, bytes.toString("utf8"), stamp.mtime),
    });
  }

  let removed = 0;
  let indexed = 0;
  sqlite.transaction(() => {
    for (const path of units.keys()) {
      if (onDisk.has(path)) continue;
      sqlite.prepare("DELETE FROM memory_units WHERE path = ?").run(path);
      removed += 1;
    }
    for (const path of issues.keys()) {
      if (!onDisk.has(path)) {
        sqlite.prepare("DELETE FROM memory_issues WHERE path = ?").run(path);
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
      const owner = z
        .object({ path: z.string() })
        .optional()
        .parse(
          sqlite
            .prepare("SELECT path FROM memory_units WHERE id = ?")
            .get(parsed.unit.id),
        );
      /** A copy of another file keeps its id; the file already indexed keeps it, and the copy waits until it gets its own. */
      if (owner && owner.path !== path && onDisk.has(owner.path)) {
        writeIssue(
          sqlite,
          {
            path,
            reason: "duplicate-id",
            message: `\`${owner.path}\` already uses the id \`${parsed.unit.id}\`.`,
          },
          stamp,
          sha256,
        );
        continue;
      }
      writeUnit(sqlite, parsed.unit, stamp, sha256);
      indexed += 1;
    }
  })();

  return {
    indexed,
    removed,
    total: countMemoryUnits(sqlite),
    issues: listMemoryIssues(sqlite),
  };
}

function countMemoryUnits(sqlite: Database.Database): number {
  return z
    .object({ count: z.number() })
    .parse(sqlite.prepare("SELECT count(*) AS count FROM memory_units").get())
    .count;
}

export function listMemoryIssues(
  sqlite: Database.Database,
): Array<MemoryIssue> {
  return z
    .array(IssueRowSchema)
    .parse(
      sqlite
        .prepare(
          "SELECT path, reason, message FROM memory_issues ORDER BY path",
        )
        .all(),
    );
}

const UnitRowSchema = z.object({
  id: z.string(),
  path: z.string(),
  version: z.number(),
  kind: z.enum(MEMORY_KINDS),
  scope: z.string(),
  actor: z.string(),
  occurred_at: z.string().nullable(),
  recorded_at: z.string(),
  saves: z.string(),
  supersedes: z.string().nullable(),
  title: z.string(),
  body: z.string(),
  extra: z.string(),
  managed: z.number(),
});

function unitFromRow(row: z.infer<typeof UnitRowSchema>): MemoryUnit {
  return {
    id: row.id,
    path: row.path,
    version: row.version,
    kind: row.kind,
    scope: row.scope,
    actor: row.actor,
    occurredAt: row.occurred_at,
    recordedAt: row.recorded_at,
    saves: z.array(z.string()).parse(JSON.parse(row.saves)),
    supersedes: row.supersedes,
    title: row.title,
    body: row.body,
    extra: z
      .record(z.string(), z.custom<JsonValue>(isJsonValue))
      .parse(JSON.parse(row.extra)),
    managed: row.managed === 1,
  };
}

const UNIT_COLUMNS =
  "id, path, version, kind, scope, actor, occurred_at, recorded_at, saves, supersedes, title, body, extra, managed";

export function getMemoryUnit(
  sqlite: Database.Database,
  id: string,
): MemoryUnit | null {
  const row = UnitRowSchema.optional().parse(
    sqlite
      .prepare(`SELECT ${UNIT_COLUMNS} FROM memory_units WHERE id = ?`)
      .get(id),
  );
  return row ? unitFromRow(row) : null;
}

export interface MemoryFilter {
  /** Exact scopes, such as `global` or `project:pond`. Empty or missing means every scope. */
  scopes?: ReadonlyArray<string>;
  kinds?: ReadonlyArray<MemoryKind>;
  /**
   * Also units the person marked stale, forgot or merged away. Off by
   * default, so recall and chats never read them; extraction turns it on, so
   * a forgotten fact isn't learned again.
   */
  includeRetired?: boolean;
}

/** Matches `isRetired` in the frontmatter, from the keys the index keeps in `extra`. */
const LIVE_SQL = `json_extract(u.extra, '$.staleAt') IS NULL
  AND json_extract(u.extra, '$.forgottenAt') IS NULL
  AND json_extract(u.extra, '$.mergedInto') IS NULL`;

interface FilterClause {
  where: string;
  params: Array<string>;
}

function filterSql(filter: MemoryFilter): FilterClause {
  const clauses: Array<string> = [];
  const params: Array<string> = [];
  if (!filter.includeRetired) clauses.push(LIVE_SQL);
  if (filter.scopes?.length) {
    clauses.push(`u.scope IN (${filter.scopes.map(() => "?").join(", ")})`);
    params.push(...filter.scopes);
  }
  if (filter.kinds?.length) {
    clauses.push(`u.kind IN (${filter.kinds.map(() => "?").join(", ")})`);
    params.push(...filter.kinds);
  }
  return {
    where: clauses.length ? clauses.join(" AND ") : "1",
    params,
  };
}

export function listMemoryUnits(
  sqlite: Database.Database,
  filter: MemoryFilter = {},
): Array<MemoryUnit> {
  const { where, params } = filterSql(filter);
  return z
    .array(UnitRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT ${UNIT_COLUMNS} FROM memory_units u WHERE ${where} ORDER BY u.path`,
        )
        .all(...params),
    )
    .map(unitFromRow);
}

export interface MemoryEmbedder {
  /** The model and version the vectors come from; a new one re-embeds every unit. */
  model: string;
  embed(
    documents: Array<{ title: string; text: string }>,
  ): Promise<Array<Array<number>>>;
}

const PendingRowSchema = z.array(
  z.object({ id: z.string(), title: z.string(), body: z.string() }),
);

/**
 * Embeds units whose text changed since their vector was made, in batches.
 * Vectors are derived like everything else here: losing them only costs the
 * time to compute them again. Does nothing where sqlite-vec isn't loaded.
 */
export async function backfillMemoryVectors(
  sqlite: Database.Database,
  embedder: MemoryEmbedder,
  batch = 32,
): Promise<{ embedded: number; hasMore: boolean }> {
  if (!hasVectorSupport(sqlite)) return { embedded: 0, hasMore: false };
  const pending = PendingRowSchema.parse(
    sqlite
      .prepare(
        `SELECT id, title, body FROM memory_units
         WHERE embedding_model IS NULL OR embedding_model != ?
         ORDER BY path LIMIT ?`,
      )
      .all(embedder.model, batch),
  );
  if (pending.length === 0) return { embedded: 0, hasMore: false };
  const vectors = await embedder.embed(
    pending.map((row) => ({ title: row.title, text: row.body })),
  );
  let embedded = 0;
  sqlite.transaction(() => {
    for (const [index, row] of pending.entries()) {
      const vector = vectors[index];
      if (!vector?.length) continue;
      ensureVecTable(sqlite, vector.length);
      sqlite
        .prepare(`DELETE FROM ${VEC_TABLE} WHERE memory_id = ?`)
        .run(row.id);
      sqlite
        .prepare(`INSERT INTO ${VEC_TABLE}(memory_id, embedding) VALUES (?, ?)`)
        .run(row.id, toVecBlob(vector));
      sqlite
        .prepare("UPDATE memory_units SET embedding_model = ? WHERE id = ?")
        .run(embedder.model, row.id);
      embedded += 1;
    }
  })();
  return { embedded, hasMore: pending.length === batch };
}

/** Words of the query as quoted FTS terms, any of which may match, so a question finds memory that shares only some of its words. */
function memoryMatchQuery(query: string): string | null {
  const words = query.match(/[\p{L}\p{N}_]+/gu) ?? [];
  const unique = [...new Set(words.map((word) => word.toLowerCase()))].slice(
    0,
    32,
  );
  return unique.length ? unique.map((word) => `"${word}"`).join(" OR ") : null;
}

export interface MemorySearchInput extends MemoryFilter {
  query: string;
  /** The query's embedding from the same model as the stored vectors, when semantic search is on. */
  vector?: ArrayLike<number>;
  limit?: number;
}

export interface MemoryHit {
  unit: MemoryUnit;
  score: number;
}

const IdRowsSchema = z.array(z.object({ id: z.string() }));

/** Keyword and vector matches fused by reciprocal rank, the way Library search fuses its channels. */
export function searchMemory(
  sqlite: Database.Database,
  input: MemorySearchInput,
): Array<MemoryHit> {
  const limit = Math.max(1, Math.min(input.limit ?? 20, 200));
  const candidates = limit * 4;
  const { where, params } = filterSql(input);
  const lists: Array<Array<string>> = [];

  const match = memoryMatchQuery(input.query);
  if (match) {
    lists.push(
      IdRowsSchema.parse(
        sqlite
          .prepare(
            `SELECT u.id FROM memory_fts f
             JOIN memory_units u ON u.rowid = f.rowid
             WHERE memory_fts MATCH ? AND ${where}
             ORDER BY bm25(memory_fts, 0, 4, 1, 0.5) LIMIT ?`,
          )
          .all(match, ...params, candidates),
      ).map((row) => row.id),
    );
  }

  const dimensions = vecDimensions(sqlite);
  if (
    input.vector?.length &&
    dimensions === input.vector.length &&
    vecTableExists(sqlite)
  ) {
    const near = IdRowsSchema.parse(
      sqlite
        .prepare(
          `SELECT memory_id AS id FROM ${VEC_TABLE}
           WHERE embedding MATCH ? AND k = ? ORDER BY distance`,
        )
        .all(toVecBlob(input.vector), candidates),
    ).map((row) => row.id);
    if (near.length) {
      const admitted = new Set(
        IdRowsSchema.parse(
          sqlite
            .prepare(
              `SELECT u.id FROM memory_units u WHERE ${where} AND u.id IN (${near.map(() => "?").join(", ")})`,
            )
            .all(...params, ...near),
        ).map((row) => row.id),
      );
      lists.push(near.filter((id) => admitted.has(id)));
    }
  }

  return reciprocalRankFusion(lists)
    .slice(0, limit)
    .flatMap(({ id, score }) => {
      const unit = getMemoryUnit(sqlite, id);
      return unit ? [{ unit, score }] : [];
    });
}
