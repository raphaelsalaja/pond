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

/**
 * A Seed whose media matches the Capture the Save already holds would only repeat the ingest that
 * failed, so routine syncs leave the Save alone: for good after a terminal failure (a file over the
 * size limit, an unsupported post), and for a day after any other failure. A Seed with different
 * media, a Save with no Capture, or an explicit retry still restarts ingest.
 */
export function harvestSeedRepeatsFailure(
  save: { rawJson: { capture?: Capture | null } | null },
  seed: { rawJson: { capture?: Capture | null } },
  failure: { terminal: boolean; failedAt: Date | null },
  now = Date.now(),
): boolean {
  if (!sameMediaSet(save.rawJson?.capture, seed.rawJson.capture)) return false;
  if (failure.terminal) return true;
  return (
    failure.failedAt !== null &&
    now - failure.failedAt.getTime() < RESEED_FAILURE_BACKOFF_MS
  );
}
