import type Database from "better-sqlite3";
import { z } from "zod";
import type { EmbeddingDocument } from "../embedding-input";

const TEXT_EMBEDDING_BATCH_SIZE = 16;
/** A model that fails this often in a row is down, not tripping on one Save. */
const MAX_FAILURES_IN_A_ROW = 3;

const IdRowSchema = z.object({ id: z.string() });

/**
 * Saves after `after` whose vector is missing, came from another model, or was built from text
 * that has since changed. The same Saves the window's sweep picks.
 */
export function nextTextEmbeddingIds(
  sqlite: Database.Database,
  model: string,
  after: string,
  limit: number,
): Array<string> {
  return z
    .array(IdRowSchema)
    .parse(
      sqlite
        .prepare(
          `SELECT id FROM saves
          WHERE id > ? AND status = 'complete' AND deleted_at IS NULL
            AND (embedding_model IS NOT ? OR embedding_input IS NULL)
          ORDER BY id LIMIT ?`,
        )
        .all(after, model, limit),
    )
    .map((row) => row.id);
}

export interface TextEmbeddingBatchDeps {
  next(after: string, limit: number): Array<string>;
  read(id: string): EmbeddingDocument;
  /** Takes the vector the Library already holds for these words. True when it held one. */
  adopt?(id: string, input: string): Promise<boolean>;
  /** Absent on a computer that doesn't build vectors. It only takes the ones the Library holds. */
  embed?(title: string | null, text: string): Promise<Array<number>>;
  record(id: string, vector: Array<number>, input: string): Promise<void>;
  /** Checked between Saves, so a batch yields as soon as the computer gets busy. */
  shouldStop?: () => boolean;
  /** Quitting or switching Libraries ends the worker mid-Save. That is not a failure. */
  closing?: () => boolean;
  onError?: (id: string, cause: unknown) => void;
}

export type TextEmbeddingBatchResult =
  /** No Save after the cursor needs a vector. */
  | { state: "idle" }
  /** `waiting` Saves are left for another computer to build. */
  | { state: "embedded"; after: string; count: number; waiting: number }
  | { state: "stopped"; after: string; count: number }
  /** The model failed several Saves in a row. The cursor stays before the first of them. */
  | { state: "failing"; after: string; count: number };

/**
 * One unit of background work: a bounded run of Saves, one at a time. A vector the Library
 * already holds is taken before one is built. A Save that fails or has no words is passed over
 * until the next pass, so one bad Save never holds the rest.
 */
export async function runTextEmbeddingBatch(
  after: string,
  deps: TextEmbeddingBatchDeps,
  limit = TEXT_EMBEDDING_BATCH_SIZE,
): Promise<TextEmbeddingBatchResult> {
  const ids = deps.next(after, limit);
  if (ids.length === 0) return { state: "idle" };
  let cursor = after;
  let count = 0;
  let waiting = 0;
  let failures = 0;
  let beforeFailures = after;
  for (const id of ids) {
    if (deps.shouldStop?.()) return { state: "stopped", after: cursor, count };
    const { title, text, input } = deps.read(id);
    if (input !== null && (title?.trim() || text)) {
      try {
        if (await deps.adopt?.(id, input)) {
          count += 1;
        } else if (deps.embed) {
          await deps.record(id, await deps.embed(title, text), input);
          count += 1;
        } else {
          waiting += 1;
        }
        failures = 0;
      } catch (cause) {
        if (deps.closing?.()) return { state: "stopped", after: cursor, count };
        deps.onError?.(id, cause);
        if (failures === 0) beforeFailures = cursor;
        failures += 1;
        if (failures >= MAX_FAILURES_IN_A_ROW) {
          return { state: "failing", after: beforeFailures, count };
        }
      }
    }
    cursor = id;
  }
  return { state: "embedded", after: cursor, count, waiting };
}
