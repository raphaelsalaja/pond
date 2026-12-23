import type { Op, Source } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import {
  HARVEST_FRESH_MS,
  holdsHarvest,
  SYNC_SEED_EXTRACTORS,
} from "./harvest-freshness";
import type { TaskPayload } from "./priority";
import { needsReplyParentEnrichment } from "./reply-parent";

export const SOURCE_TASK_OPS: ReadonlyArray<Op> = [
  "harvest_metadata",
  "capture_tweet",
  "archive_page",
];

export function isSourceTask(op: Op): boolean {
  return SOURCE_TASK_OPS.includes(op);
}

interface PlannedTask {
  op: Op;
  attempts: number;
  payload: TaskPayload;
  saveSource: Source;
  rawJson: RawJson | null;
}

/**
 * Whether a source task will ask its site for anything. A harvest that already holds its Capture and a post card drawn
 * from one finish on this computer, so a site's request limits must not hold them. A card that failed once may
 * need a live screenshot, so its retries count as requests again.
 */
export function sendsSourceRequest(
  { op, attempts, payload, saveSource, rawJson }: PlannedTask,
  now: number,
): boolean {
  if (op === "harvest_metadata") {
    return payload.force === true || !holdsHarvest(rawJson, now);
  }
  if (op === "capture_tweet") {
    if (saveSource === "bluesky") return false;
    const capture = rawJson?.capture;
    const drawable = Boolean(capture?.description || capture?.media?.length);
    return attempts > 0 || !drawable || needsReplyParentEnrichment(rawJson);
  }
  return isSourceTask(op);
}

const captured = (path: string) =>
  `json_extract(saves.raw_json, '$.capture.${path}')`;

/**
 * `sendsSourceRequest` as SQL, for finding the tasks that send nothing behind a long run of ones that do. The
 * claim still asks `sendsSourceRequest` about each row this finds.
 */
export const LOCAL_TASK_SQL = {
  harvest_metadata: `
    saves.raw_json IS NOT NULL
    AND COALESCE(
      json_extract(CASE WHEN json_valid(tasks.payload) THEN tasks.payload END, '$.force'),
      0
    ) = 0
    AND json_type(saves.raw_json, '$.capture') = 'object'
    AND (
      json_extract(saves.raw_json, '$.extractedAt') > @freshAfter
      OR ${SYNC_SEED_EXTRACTORS.map((suffix) => `json_extract(saves.raw_json, '$.extractorId') LIKE '%${suffix}'`).join(" OR ")}
    )`,
  capture_tweet: `(
    saves.source = 'bluesky'
    OR (
      tasks.attempts = 0
      AND (
        ${captured("description")} != ''
        OR json_array_length(saves.raw_json, '$.capture.media') > 0
      )
      AND (
        COALESCE(${captured("replyTo.url")}, '') = ''
        OR ${captured("extras.replyParentUnavailable")} = 1
        OR ${captured("replyTo.description")} != ''
        OR ${captured("replyTo.title")} != ''
        OR json_array_length(saves.raw_json, '$.capture.replyTo.media') > 0
        OR json_type(saves.raw_json, '$.capture.replyTo.quoted') = 'object'
      )
    )
  )`,
} satisfies Partial<Record<Op, string>>;

/** An `extractedAt` older than this is no longer fresh. */
export function freshHarvestCutoff(now: number): string {
  return new Date(now - HARVEST_FRESH_MS).toISOString();
}
