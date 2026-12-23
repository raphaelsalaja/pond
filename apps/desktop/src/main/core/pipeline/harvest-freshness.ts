import type { Capture } from "@pond/schema/raw";

/** Ends the extractor id of a Capture that `list-seed.ts` read from a list walk. */
export const LIST_SEED_EXTRACTOR = "-list-seed";

/** How every Seed a sync reads from a list ends its extractor id: list Sources, X bookmarks, and Threads saves. */
export const SYNC_SEED_EXTRACTORS: ReadonlyArray<string> = [
  LIST_SEED_EXTRACTOR,
  "-bookmark-seed",
  "-saved-seed",
];

export const HARVEST_FRESH_MS = 24 * 60 * 60 * 1000;

interface HarvestedRawJson {
  capture?: Partial<Capture>;
  extractorId?: string;
  extractedAt?: string;
}

export function isFreshHarvest(
  rawJson: HarvestedRawJson | null,
  now = Date.now(),
): boolean {
  if (!rawJson?.extractedAt || !rawJson.capture) return false;
  const ms = Date.parse(rawJson.extractedAt);
  if (!Number.isFinite(ms)) return false;
  return now - ms < HARVEST_FRESH_MS;
}

export function isSyncSeed(rawJson: HarvestedRawJson | null): boolean {
  const id = rawJson?.extractorId;
  return (
    id !== undefined &&
    SYNC_SEED_EXTRACTORS.some((suffix) => id.endsWith(suffix))
  );
}

/**
 * Whether a waiting Save can skip reading its post. A Seed from a sync counts however long the queue took to
 * reach it, or a day with downloads paused would turn a whole import back into one request per Save. Its media
 * links may have expired by then, and only then does the media download ask for the post.
 */
export function holdsHarvest(
  rawJson: HarvestedRawJson | null,
  now = Date.now(),
): boolean {
  if (isFreshHarvest(rawJson, now)) return true;
  return Boolean(rawJson?.capture) && isSyncSeed(rawJson);
}
