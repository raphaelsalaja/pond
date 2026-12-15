import type {
  Op,
  SaveStatus,
  Source,
  TaskDeferredReason,
  TaskStatus,
} from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import type {
  TrayPanelActivityItem,
  TrayPanelAttentionItem,
} from "../../../shared/tray-panel-contracts";

export interface TrayPanelTaskInput {
  op: Op;
  status: TaskStatus;
  deferredReason: TaskDeferredReason | null;
  lastError: string | null;
  updatedAt: number;
}

export interface TrayPanelSaveInput {
  id: string;
  title: string | null;
  url: string;
  source: Source;
  status: SaveStatus;
  savedAt: number;
  tasks: Array<TrayPanelTaskInput>;
}

export interface TrayPanelGateInput {
  source: Source;
  state: "closed" | "open" | "half_open" | "paused";
  reason:
    | "rate_limit"
    | "transient_failures"
    | "at_risk"
    | "manual"
    | "global_pause"
    | "auth_required"
    | null;
  retryAt: number | null;
}

const STAGE_LABELS = {
  harvest_metadata: "Reading page",
  capture_tweet: "Capturing post",
  render_text_cover: "Rendering cover",
  fetch_blobs: "Downloading media",
  archive_page: "Archiving site",
  fetch_video_ytdlp: "Downloading video",
  ensure_poster: "Making poster",
  fetch_avatar: "Fetching avatar",
  finalize: "Finalizing",
} satisfies Record<Op, string>;

const STATE_RANK = {
  running: 0,
  retrying: 1,
  waiting: 2,
  failed: 3,
} satisfies Record<TrayPanelActivityItem["state"], number>;

export function displaySaveTitle(title: string | null, url: string): string {
  const named = title?.trim();
  if (named) return named;
  try {
    return new URL(url).hostname || url;
  } catch {
    return url || "Untitled";
  }
}

export function humanizeIngestError(error: string | null): string {
  if (!error) return "Couldn't finish this save";
  const tail = error
    .replace(/^[A-Za-z]*Error:\s*/, "")
    .replace(/^[a-z0-9_-]+:\s*/, "")
    .trim();
  if (!tail) return "Couldn't finish this save";
  return tail.charAt(0).toUpperCase() + tail.slice(1);
}

function currentTask(save: TrayPanelSaveInput): TrayPanelTaskInput | null {
  return (
    save.tasks.find((task) => task.status === "running") ??
    save.tasks.find((task) => task.status === "dead") ??
    save.tasks.find((task) => task.status === "blocked") ??
    save.tasks.find((task) => task.status !== "done") ??
    null
  );
}

function latestError(save: TrayPanelSaveInput): string | null {
  let latest: TrayPanelTaskInput | null = null;
  for (const task of save.tasks) {
    if (task.status === "done" || !task.lastError) continue;
    if (!latest || task.updatedAt > latest.updatedAt) latest = task;
  }
  return latest?.lastError ?? null;
}

function activityState(
  save: TrayPanelSaveInput,
): TrayPanelActivityItem["state"] | null {
  if (save.status === "failed") return "failed";
  if (save.status !== "ingesting") return null;
  if (save.tasks.some((task) => task.status === "running")) return "running";
  if (
    save.tasks.some(
      (task) =>
        task.status === "deferred" && task.deferredReason === "retry_backoff",
    )
  ) {
    return "retrying";
  }
  if (
    save.tasks.some(
      (task) => task.status === "blocked" || task.status === "dead",
    )
  ) {
    return "failed";
  }
  return "waiting";
}

export function projectTrayPanelActivity(
  rows: ReadonlyArray<TrayPanelSaveInput>,
  limit = 3,
): Array<TrayPanelActivityItem> {
  return rows
    .flatMap((save) => {
      const state = activityState(save);
      if (!state) return [];
      const task = currentTask(save);
      const done = save.tasks.filter((task) => task.status === "done").length;
      return [
        {
          id: save.id,
          title: displaySaveTitle(save.title, save.url),
          url: save.url,
          source: save.source,
          state,
          stage: task ? STAGE_LABELS[task.op] : null,
          progress: save.tasks.length > 0 ? done / save.tasks.length : 0,
          error:
            state === "failed" ? humanizeIngestError(latestError(save)) : null,
        },
      ];
    })
    .toSorted(
      (left, right) =>
        STATE_RANK[left.state] - STATE_RANK[right.state] ||
        right.progress - left.progress,
    )
    .slice(0, limit);
}

function retryDetail(retryAt: number | null, now: number): string {
  if (!retryAt || retryAt <= now) return "Pond will try again soon";
  const minutes = Math.ceil((retryAt - now) / 60_000);
  if (minutes < 1) return "Pond will try again soon";
  if (minutes < 60) return `Trying again in ${minutes}m`;
  return `Trying again in ${Math.ceil(minutes / 60)}h`;
}

function gateAttention(
  gate: TrayPanelGateInput,
  now: number,
): TrayPanelAttentionItem | null {
  if (gate.state === "closed" || gate.reason === "global_pause") return null;
  const source = sourceLabel(gate.source);
  if (gate.reason === "auth_required") {
    return {
      id: `source-${gate.source}-auth`,
      kind: "source",
      title: `${source} sign-in required`,
      detail: "Reconnect it to keep saving",
      tone: "error",
      target: "sources",
    };
  }
  if (gate.state === "paused" || gate.reason === "manual") {
    return {
      id: `source-${gate.source}-paused`,
      kind: "source",
      title: `${source} is paused`,
      detail: "Resume it from Sources",
      tone: "warning",
      target: "sources",
    };
  }
  return {
    id: `source-${gate.source}-gate`,
    kind: "source",
    title: `${source} is cooling down`,
    detail: retryDetail(gate.retryAt, now),
    tone: "warning",
    target: "sources",
  };
}

export function projectTrayPanelAttention(
  rows: ReadonlyArray<TrayPanelSaveInput>,
  gates: ReadonlyArray<TrayPanelGateInput>,
  now = Date.now(),
  limit = 3,
): Array<TrayPanelAttentionItem> {
  const failed = rows
    .filter((save) => save.status === "failed")
    .slice(0, 2)
    .map((save) => ({
      id: `save-${save.id}`,
      kind: "save" as const,
      title: displaySaveTitle(save.title, save.url),
      detail: humanizeIngestError(latestError(save)),
      tone: "error" as const,
      target: "downloads" as const,
    }));
  const sourceItems = gates.flatMap((gate) => {
    const item = gateAttention(gate, now);
    return item ? [item] : [];
  });
  return [...failed, ...sourceItems].slice(0, limit);
}
