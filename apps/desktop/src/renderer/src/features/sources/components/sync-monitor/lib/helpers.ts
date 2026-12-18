import { messages } from "@shared/i18n";
import type { SyncSourceStatus } from "@/features/sources/state/sync-monitor";
import { relativeTime } from "@/shared/lib/relative-time";

const t = messages("sources");

type CardTone = "run" | "ok" | "err" | "idle" | "paused";

export interface CardModel {
  tone: CardTone;
  statusText: string;
  connected: boolean;
  meta: string;
  lastText: string;
}

export function cardModel(status: SyncSourceStatus | undefined): CardModel {
  const state = status?.state ?? "idle";
  const connected = status?.connected ?? false;
  const lastText = status?.lastSyncedAt
    ? relativeTime(status.lastSyncedAt)
    : "—";

  if (state === "running") {
    return {
      tone: "run",
      statusText: status?.message ?? t("syncSyncingStatus"),
      connected: true,
      meta: "now",
      lastText: "now",
    };
  }
  if (state === "auth_required") {
    return {
      tone: "paused",
      statusText: t("syncExpiredStatus"),
      connected,
      meta: t("syncSignInAgainHint"),
      lastText,
    };
  }
  if (state === "paused") {
    return {
      tone: "paused",
      statusText: t("statusPausedLabel"),
      connected,
      meta: status?.message ?? t("syncBackingOffHint"),
      lastText,
    };
  }
  if (state === "error") {
    return {
      tone: "err",
      statusText: t("statusFailedLabel"),
      connected,
      meta: status?.lastError ?? t("syncFailedMessage"),
      lastText,
    };
  }
  if (!connected) {
    return {
      tone: "idle",
      statusText: t("statusOfflineLabel"),
      connected: false,
      meta: t("syncSetUpHint"),
      lastText: "—",
    };
  }
  if (state === "done") {
    return {
      tone: "ok",
      statusText: t("syncSyncedStatus"),
      connected,
      meta: t("syncManualHint"),
      lastText,
    };
  }
  return {
    tone: "idle",
    statusText: status?.lastSyncedAt
      ? t("syncReadyStatus")
      : t("syncConnectedStatus"),
    connected,
    meta: t("syncManualHint"),
    lastText,
  };
}
