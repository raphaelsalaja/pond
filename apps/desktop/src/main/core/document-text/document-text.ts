import type Database from "better-sqlite3";
import { z } from "zod";
import { PDF_TEXT_VERSION } from "./pdf-text";

/**
 * `save_document_text` holds the text layer of each Save's PDF. It is derived from the file
 * in the Library, so rebuilding the index empties it and this queue reads every PDF again.
 * Its triggers copy the text into the Save's search row (see `migrations.ts`).
 */

export type DocumentTextStatus =
  | "ok"
  | "empty"
  | "too-large"
  | "locked"
  | "failed"
  | "missing";

/** A file that fails three times stays failed until it changes or the extractor version does. */
const MAX_ATTEMPTS = 3;
const RETRY_AFTER_MS = 15 * 60_000;

/** One PDF per Save: the first by path, so the choice is stable between passes. */
const PDF_ASSETS = `
  SELECT a.save_id, MIN(a.path) AS path, a.size, a.sha256 || ':' || a.size AS source
  FROM save_assets a
  JOIN saves s ON s.id = a.save_id AND s.deleted_at IS NULL
  WHERE lower(COALESCE(a.mime_type, '')) = 'application/pdf'
    OR lower(a.path) LIKE '%.pdf'
  GROUP BY a.save_id`;

const JobRowSchema = z.object({
  save_id: z.string(),
  path: z.string(),
  size: z.number(),
  source: z.string(),
});

export interface DocumentTextJob {
  saveId: string;
  path: string;
  size: number;
  /** The file's hash and size, so a replaced file is read again. */
  source: string;
}

/** A row is settled when it matches the file and version, and is final, out of attempts, or backing off. */
export function nextDocumentTextJobs(
  sqlite: Database.Database,
  limit: number,
  now = Date.now(),
): Array<DocumentTextJob> {
  return z
    .array(JobRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT p.save_id, p.path, p.size, p.source FROM (${PDF_ASSETS}) p
          WHERE NOT EXISTS (
            SELECT 1 FROM save_document_text d
            WHERE d.save_id = p.save_id AND d.source = p.source AND d.version = @version
              AND (d.status NOT IN ('failed', 'missing')
                OR d.attempts >= ${MAX_ATTEMPTS}
                OR d.updated_at >= @retryBefore)
          )
          LIMIT @limit`,
        )
        .all({
          version: PDF_TEXT_VERSION,
          retryBefore: now - RETRY_AFTER_MS,
          limit,
        }),
    )
    .map((row) => ({
      saveId: row.save_id,
      path: row.path,
      size: row.size,
      source: row.source,
    }));
}

export function recordDocumentText(
  sqlite: Database.Database,
  record: {
    saveId: string;
    source: string;
    status: DocumentTextStatus;
    body?: string | null;
    error?: string | null;
    now?: number;
  },
): void {
  const failing = record.status === "failed" || record.status === "missing";
  sqlite
    .prepare(
      `INSERT INTO save_document_text (save_id, source, version, status, body, attempts, error, updated_at)
      VALUES (@saveId, @source, @version, @status, @body, @attempts, @error, @now)
      ON CONFLICT(save_id) DO UPDATE SET
        attempts = CASE WHEN @failing = 1
          THEN (CASE WHEN save_document_text.source = excluded.source
            AND save_document_text.version = excluded.version
            THEN save_document_text.attempts ELSE 0 END) + 1
          ELSE 0 END,
        source = excluded.source,
        version = excluded.version,
        status = excluded.status,
        body = CASE WHEN @failing = 1 AND save_document_text.source = excluded.source
          THEN save_document_text.body ELSE excluded.body END,
        error = excluded.error,
        updated_at = excluded.updated_at`,
    )
    .run({
      saveId: record.saveId,
      source: record.source,
      version: PDF_TEXT_VERSION,
      status: record.status,
      body: record.status === "ok" ? (record.body ?? null) : null,
      attempts: failing ? 1 : 0,
      failing: failing ? 1 : 0,
      error: record.error ?? null,
      now: record.now ?? Date.now(),
    });
}

/** Drops text for Saves that no longer hold a PDF, so search stops matching words that are gone. */
export function deleteOrphanDocumentText(sqlite: Database.Database): number {
  return sqlite
    .prepare(
      `DELETE FROM save_document_text
      WHERE save_id NOT IN (
        SELECT a.save_id FROM save_assets a
        WHERE lower(COALESCE(a.mime_type, '')) = 'application/pdf'
          OR lower(a.path) LIKE '%.pdf'
      )`,
    )
    .run().changes;
}

/** Matches the renderer's embedding text cap, so the excerpt never crowds out the rest of the Save. */
export const DOCUMENT_EXCERPT_CHARS = 2000;

const BodySchema = z.object({ body: z.string().nullable() });

/** The start of a Save's document text, for the Save's text embedding. */
export function documentTextExcerpt(
  sqlite: Database.Database,
  saveId: string,
  maxChars: number,
): string | null {
  const row = BodySchema.optional().parse(
    sqlite
      .prepare(
        "SELECT substr(body, 1, ?) AS body FROM save_document_text WHERE save_id = ? AND status = 'ok'",
      )
      .get(maxChars, saveId),
  );
  return row?.body || null;
}
