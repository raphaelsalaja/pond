import { sql } from "drizzle-orm";

/** Malformed JSON reads as null instead of throwing, which would fail the index build and keep the Library from opening. */
function rawJsonHas(path: string): string {
  return `CASE WHEN json_valid(raw_json) THEN json_extract(raw_json, '${path}') END IS NOT NULL`;
}

/**
 * True for a Save whose blob fetch gave up on some of its media. `saves_media_exhausted_idx` is
 * built on this expression, and SQLite only uses it for a query that repeats the same one.
 */
export const MEDIA_EXHAUSTED_SQL = rawJsonHas(
  "$.capture.extras.mediaFetchExhausted",
);

export const mediaExhausted = sql.raw(MEDIA_EXHAUSTED_SQL);

export const hasCapture = sql.raw(rawJsonHas("$.capture"));
