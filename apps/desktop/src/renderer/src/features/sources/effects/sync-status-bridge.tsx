import { useEffect } from "react";
import { refetchAccounts } from "@/features/sources/hooks/use-accounts";
import { refetchWatches } from "@/features/sources/hooks/use-watches";
import { syncMonitor } from "@/features/sources/state/sync-monitor";

/** Runs that end close together, as in Fetch All, share one reload. */
const RELOAD_DELAY_MS = 250;

export function SyncStatusBridge() {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const off = window.pond.onSyncStatus((update) => {
      const wasRunning = syncMonitor.get(update.accountId)?.state === "running";
      syncMonitor.ingest(update);
      /** Save counts and last fetch times come from the source lists, so a finished run reloads them. */
      const ended =
        update.state === "done" || (wasRunning && update.state !== "running");
      if (!ended || timer) return;
      timer = setTimeout(() => {
        timer = null;
        void refetchAccounts();
        void refetchWatches();
      }, RELOAD_DELAY_MS);
    });
    return () => {
      off();
      if (timer) clearTimeout(timer);
    };
  }, []);

  return null;
}
