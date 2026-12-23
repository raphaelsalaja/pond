import type { Source } from "@pond/schema/db";
import { net } from "electron";
import log from "electron-log/main.js";
import { syncAccount } from ".";
import { isAllPaused, isSourcePausedByUser } from "../pipeline/rate-governor";
import { sourceNeedsSignIn } from "../pipeline/source-admission";
import { getPrefs } from "../prefs";
import { isAccountConnected } from "../refresh/harvest-window";
import { isSyncBlockedByStorageGuard } from "../storage-watcher";
import { listAccounts, patchAccountSync } from "./accounts";
import { continuesAt } from "./continuation";
import { emit, inFlight } from "./sync-status";

/**
 * Starts each walk whose time has come. Nothing here reaches a Source until then, and a walk that can't start yet
 * keeps its place, so it goes on after a pause ends, a sign-in, or a restart.
 */
export async function continueListWalks(
  isOnline = () => net.isOnline(),
): Promise<void> {
  const now = Date.now();
  const due = (await listAccounts()).filter(
    ({ sync }) =>
      sync.continuation &&
      sync.resumeCursor &&
      !sync.paused &&
      Date.parse(sync.continuation.at) <= now,
  );
  if (due.length === 0 || isAllPaused() || isSyncBlockedByStorageGuard()) {
    return;
  }
  if (!(await getPrefs()).system.fetchOnThisDevice || !isOnline()) return;
  const started = new Set<Source>();
  for (const account of due) {
    const { id, source, sync } = account;
    /** Accounts of one Source share its budget, so they take turns. */
    const busy =
      started.has(source) ||
      [...inFlight.values()].some((run) => run.source === source);
    if (
      busy ||
      isSourcePausedByUser(source) ||
      (await sourceNeedsSignIn(source)) ||
      !(await isAccountConnected(account).catch(() => false))
    ) {
      continue;
    }
    const at = await continuesAt(source);
    if (at > now && sync.continuation) {
      /** Something else used the budget, or the Source asked for a longer break. */
      await patchAccountSync(id, {
        continuation: {
          ...sync.continuation,
          at: new Date(at).toISOString(),
        },
      });
      emit({ accountId: id, source, state: "done" });
      continue;
    }
    started.add(source);
    log.info(`[pond sync] continuing the ${source} list for ${id}`);
    void syncAccount(id, {
      trigger: "continue",
      forceFull: sync.continuation?.full,
    });
  }
}
