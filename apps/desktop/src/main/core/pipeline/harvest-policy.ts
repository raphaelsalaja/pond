import type { SaveStatus } from "@pond/schema/db";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { Capture } from "@pond/schema/raw";
import { isFreshHarvest } from "./harvest-freshness";

export function harvestShouldIgnoreSave(save: {
  status: SaveStatus;
  deletedAt: Date | null;
}): boolean {
  return save.status === "skipped" || save.deletedAt !== null;
}

/** Saving a trashed page again asks for it back; background runs such as sync leave it in Trash. */
export function harvestShouldRestoreSave(
  save: { deletedAt: Date | null },
  interactive: boolean,
): boolean {
  return interactive && save.deletedAt !== null;
}

/** Saving a skipped page yourself asks for it, whatever an import filter or an earlier Skip decided. */
export function harvestShouldReviveSave(
  save: { status: SaveStatus },
  interactive: boolean,
): boolean {
  return interactive && save.status === "skipped";
}

/** A reconnected account can take ownership of Saves from a disconnected account. */
export function harvestShouldAdoptSave(
  save: { accountId: string | null },
  accountId: string | undefined,
  connectedAccountIds: ReadonlySet<string>,
  adoptOrphaned = true,
): boolean {
  if (!adoptOrphaned) return false;
  if (!accountId || save.accountId === null) return false;
  if (save.accountId === accountId) return false;
  return !connectedAccountIds.has(save.accountId);
}

/**
 * A Seed restarts ingest for a Save that ingest gave up on, or one still retrying after a failed task,
 * so the next attempt reads the Seed's Capture instead of repeating the harvest that failed.
 * A retrying Save that already holds a fresh Capture keeps its own retries, so a Save that fails for
 * another reason still settles instead of being restarted by every sync.
 */
export function harvestShouldReseedSave(
  save: {
    status: SaveStatus;
    deletedAt: Date | null;
    rawJson: Parameters<typeof isFreshHarvest>[0];
  },
  input: { retrying: boolean; now?: number },
): boolean {
  if (harvestShouldIgnoreSave(save)) return false;
  if (save.status === "failed") return true;
  return (
    save.status === "ingesting" &&
    input.retrying &&
    !isFreshHarvest(save.rawJson, input.now)
  );
}

/** How long a Seed that brings nothing new waits after a non-terminal failure before it may restart ingest. */
export const RESEED_FAILURE_BACKOFF_MS = 24 * 60 * 60 * 1000;

function mediaSet(capture: Capture | null | undefined): Set<string> {
  return new Set(walkCaptureMedia(capture).map((media) => media.url));
}

function sameMediaSet(
  current: Capture | null | undefined,
  incoming: Capture | null | undefined,
): boolean {
  if (!current || !incoming) return false;
  const a = mediaSet(current);
  const b = mediaSet(incoming);
  if (a.size !== b.size) return false;
  for (const url of a) if (!b.has(url)) return false;
  return true;
}

interface ObservedCapture {
  capture?: Capture | null;
  extractedAt?: string;
}

/** The stored Capture wins over a Seed with fewer media, or with as many media seen at an earlier time. */
export function storedCaptureIsRicher(
  stored: ObservedCapture | null,
  seed: ObservedCapture,
): boolean {
  if (!stored?.capture) return false;
  const storedCount = mediaSet(stored.capture).size;
  const seedCount = mediaSet(seed.capture).size;
  if (storedCount !== seedCount) return storedCount > seedCount;
  return (
    Date.parse(stored.extractedAt ?? "") > Date.parse(seed.extractedAt ?? "")
  );
}

/**
 * A Seed whose media matches the Capture the Save already holds, or that is sparser or older than it,
 * would only repeat the ingest that failed. Routine syncs then leave the Save alone: for good after a
 * terminal failure (a file over the size limit, an unsupported post), and for a day after any other
 * failure. A Seed with new media, a Save with no Capture, or an explicit retry still restarts ingest.
 */
export function harvestSeedRepeatsFailure(
  save: { rawJson: ObservedCapture | null },
  seed: { rawJson: ObservedCapture },
  failure: { terminal: boolean; failedAt: Date | null },
  now = Date.now(),
): boolean {
  const bringsNothingNew =
    sameMediaSet(save.rawJson?.capture, seed.rawJson.capture) ||
    storedCaptureIsRicher(save.rawJson, seed.rawJson);
  if (!bringsNothingNew) return false;
  if (failure.terminal) return true;
  return (
    failure.failedAt !== null &&
    now - failure.failedAt.getTime() < RESEED_FAILURE_BACKOFF_MS
  );
}
