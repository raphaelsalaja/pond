import type { Op, Source } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import { isFreshHarvest } from "./harvest-freshness";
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
 * Whether a source task will ask its site for anything. A harvest with a fresh Capture and a post card drawn
 * from one finish on this computer, so a site's request limits must not hold them. A card that failed once may
 * need a live screenshot, so its retries count as requests again.
 */
export function sendsSourceRequest(
  { op, attempts, payload, saveSource, rawJson }: PlannedTask,
  now: number,
): boolean {
  if (op === "harvest_metadata") {
    return payload.force === true || !isFreshHarvest(rawJson, now);
  }
  if (op === "capture_tweet") {
    if (saveSource === "bluesky") return false;
    const capture = rawJson?.capture;
    const drawable = Boolean(capture?.description || capture?.media?.length);
    return attempts > 0 || !drawable || needsReplyParentEnrichment(rawJson);
  }
  return isSourceTask(op);
}
