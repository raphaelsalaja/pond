import type { Source } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import log from "electron-log/main.js";
import { isSourcePausedByUser } from "../pipeline/rate-governor";

export interface SyncStatusUpdate {
  accountId: string;
  source: Source;
  state: "idle" | "running" | "done" | "error" | "auth_required" | "paused";
  message?: string;
  progress?: { current: number; total: number };
  lastSyncedAt?: string | null;
  lastError?: string | null;
}

const GAP_TEXT = new Map<string, string>([
  ["auth_required", "sign-in needed"],
  ["checkpoint", "confirmation needed"],
  ["rate_limited", "rate limited"],
  ["timeout", "timed out"],
  ["no_match", "not available"],
  ["fallback", "unavailable"],
  ["unknown", "failed"],
  ["page_error", "page error"],
]);

export function listGapNote(label: string, reason: string): string {
  return `${label} unavailable (${GAP_TEXT.get(reason) ?? reason}).`;
}

type StatusListener = (update: SyncStatusUpdate) => void;
const listeners = new Set<StatusListener>();

export function subscribeToSyncStatus(cb: StatusListener): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

export function emit(update: SyncStatusUpdate): void {
  for (const cb of listeners) {
    try {
      cb(update);
    } catch (error) {
      log.warn("[pond sync] status listener threw", error);
    }
  }
}

export interface InFlight {
  controller: AbortController;
  startedAt: number;
  watchdog: ReturnType<typeof setTimeout>;
  source: Source;
}

export const inFlight = new Map<string, InFlight>();

export function isSyncing(accountId: string): boolean {
  return inFlight.has(accountId);
}

export function cancelAllSyncs(): void {
  for (const accountId of Array.from(inFlight.keys())) {
    cancelSync(accountId);
  }
}

/** Stops a source's running fetches, which would otherwise wait on the pause and report a rate limit. */
export function cancelSourceSyncs(source: Source): void {
  for (const [accountId, entry] of inFlight) {
    if (entry.source === source) cancelSync(accountId);
  }
}

/** Whether a fetch must wait because the user paused its source. Only a fetch they asked for says so. */
export function skipsPausedSource(
  accountId: string,
  source: Source,
  trigger: "manual" | "cron" | "launch" = "manual",
): boolean {
  if (!isSourcePausedByUser(source)) return false;
  log.info(`[pond sync] ${source} is paused, skipping ${accountId}`);
  if (trigger === "manual") {
    emit({
      accountId,
      source,
      state: "paused",
      message: `${sourceLabel(source)} is paused. Resume it in Downloads.`,
    });
  }
  return true;
}

export function cancelSync(accountId: string): void {
  const entry = inFlight.get(accountId);
  if (!entry) return;
  entry.controller.abort();
  emit({
    accountId,
    source: entry.source,
    state: "running",
    message: "Stopping",
  });
}
