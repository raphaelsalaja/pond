import { isSource } from "@pond/schema/sources";
import { IPC } from "../../../shared/constants";
import {
  isAllPaused,
  pauseAll,
  resumeAll,
  resumeSource,
} from "../../core/pipeline/rate-governor";
import { libraryHandle } from "../helpers";

/** Sync reaches every source's client, so it loads on the first call instead of at launch. */
const loadSync = () => import("../../core/sync");
const loadWatches = () => import("../../core/sync/watches");

export function registerSyncHandlers(): void {
  libraryHandle(
    IPC.syncRunNow,
    async (_, accountId: string, opts?: { forceFull?: boolean }) => {
      const id = String(accountId);
      const { isSyncing, syncAccount } = await loadSync();
      if (isSyncing(id)) {
        return { ok: false as const, reason: "already_running" as const };
      }
      if (await (await loadWatches()).getWatch(id)) {
        const { watchNow } = await import("../../core/watch/run");
        void watchNow(id, {
          trigger: "manual",
          depth: opts?.forceFull ? "older" : "latest",
        });
        return { ok: true as const };
      }
      void syncAccount(id, {
        trigger: "manual",
        forceFull: opts?.forceFull ?? false,
      });
      return { ok: true as const };
    },
  );

  libraryHandle(IPC.syncStatus, async (_, accountId: string) => {
    const id = String(accountId);
    const { getAccountSync, isSyncing } = await loadSync();
    const { getWatch, getWatchSync } = await loadWatches();
    const cfg = (await getWatch(id))
      ? await getWatchSync(id)
      : await getAccountSync(id);
    return {
      ok: true as const,
      running: isSyncing(id),
      lastSyncedAt: cfg.lastSyncedAt,
      lastError: cfg.lastError,
    };
  });

  libraryHandle(IPC.syncRunAll, async (_, opts?: { forceFull?: boolean }) => {
    const { isSyncAllSourcesRunning, syncAllSources } = await loadSync();
    if (isSyncAllSourcesRunning()) {
      return { ok: false as const, reason: "already_running" as const };
    }
    await syncAllSources({
      trigger: "manual",
      forceFull: opts?.forceFull ?? false,
    });
    return { ok: true as const };
  });

  libraryHandle(IPC.syncCancel, async (_, accountId: string) => {
    const id = String(accountId);
    const { isSyncing, stopSync } = await loadSync();
    const running = isSyncing(id);
    await stopSync(id);
    return { ok: true as const, running };
  });

  libraryHandle(IPC.governorSetPaused, async (_, paused: boolean) => {
    if (paused) await pauseAll();
    else await resumeAll();
    return { ok: true as const, allPaused: isAllPaused() };
  });

  libraryHandle(IPC.governorResumeSource, async (_, source: string) => {
    if (isSource(source)) await resumeSource(source);
    return { ok: true as const };
  });
}
