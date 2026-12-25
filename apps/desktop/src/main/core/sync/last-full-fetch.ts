import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { net } from "electron";
import log from "electron-log/main.js";
import { isSyncAllSourcesRunning } from ".";
import { resolvePaths } from "../../paths";
import { isAllPaused } from "../pipeline/rate-governor";
import { subscribePrefs } from "../prefs";
import { subscribeToSyncStops } from "./sync-status";

/** When this computer last fetched every Source, kept beside the open Library's index so it never syncs. */
export interface LastFullFetch {
  /** When the last fetch started, or 0 when there is no readable time, which makes the schedule due. */
  read: () => number;
  /** Runs a fetch of every Source and saves when it started, once it has finished. */
  run: (fetch: () => Promise<void>) => Promise<void>;
}

interface LastFullFetchDeps {
  file: () => string;
  /** While this is true, a new fetch only waits for the one in progress. */
  isFetching: () => boolean;
  onStop: (stopped: () => void) => void;
  /** Whether Sources could still be fetched when the fetch ended. */
  canFetch: () => boolean;
}

export function createLastFullFetch(deps: LastFullFetchDeps): LastFullFetch {
  let held: { path: string; at: number } | undefined;
  let saving = false;
  let stopped = false;
  /** A fetch that is cut short still resolves like a finished one. */
  deps.onStop(() => {
    if (deps.isFetching()) stopped = true;
  });
  return {
    read: () => {
      const path = deps.file();
      if (held?.path !== path) held = { path, at: readTime(path) };
      return held.at;
    },
    run: async (fetch) => {
      const path = deps.file();
      const at = Date.now();
      const joins = deps.isFetching();
      /** One of these keeps its own start time, and a stopped one can belong to the Library open before. */
      if (joins && (saving || stopped)) return fetch();
      held = { path, at };
      /** Fetch All started by hand doesn't move the saved time. */
      if (joins) return fetch();
      stopped = false;
      saving = true;
      try {
        await fetch();
        if (!stopped && deps.canFetch()) saveTime(path, at);
      } finally {
        saving = false;
      }
    },
  };
}

function readTime(path: string): number {
  try {
    return Number(readFileSync(path, "utf8")) || 0;
  } catch {
    return 0;
  }
}

function saveTime(path: string, at: number): void {
  try {
    writeFileSync(path, String(at), "utf8");
  } catch (error) {
    log.warn("[pond sync] saving the last fetch time failed", error);
  }
}

export const lastFullFetch = createLastFullFetch({
  file: () => {
    const { indexesDir, libraryId } = resolvePaths();
    return join(indexesDir, `${libraryId}.last-full-fetch`);
  },
  isFetching: isSyncAllSourcesRunning,
  onStop: (stopped) => {
    subscribeToSyncStops(stopped);
    subscribePrefs((prefs) => {
      if (!prefs.system.fetchOnThisDevice) stopped();
    });
  },
  canFetch: () => net.isOnline() && !isAllPaused(),
});
