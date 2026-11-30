import type { SaveStatus } from "@pond/schema/db";
import { isFreshHarvest } from "./harvest-freshness";

export function harvestShouldIgnoreSave(save: {
  status: SaveStatus;
  deletedAt: Date | null;
}): boolean {
  return save.status === "skipped" || save.deletedAt !== null;
}

/** Saving a trashed page again asks for it back; background runs such as sync leave it in Trash. */
export function harvestShouldRestoreSave(
  save: { status: SaveStatus; deletedAt: Date | null },
  interactive: boolean,
): boolean {
  return interactive && save.deletedAt !== null && save.status !== "skipped";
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
