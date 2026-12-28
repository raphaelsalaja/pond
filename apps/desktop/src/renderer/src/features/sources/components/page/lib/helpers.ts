import type { WatchKind } from "@pond/schema/db";
import { watchHandleLabel } from "@pond/schema/watches";
import { messages } from "@shared/i18n";
import { watchSourceName } from "@shared/watch-source";
import { cardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { CardModel } from "@/features/sources/components/sync-monitor/lib/helpers";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import {
  remoteFolderService,
  watchedFolderTitle,
} from "@/features/sources/hooks/use-watched-folder";
import type { WatchedFolderStatus } from "@/features/sources/hooks/use-watched-folder";
import type { WatchRow } from "@/features/sources/hooks/use-watches";
import { continuesLabel } from "@/features/sources/lib/continuation";
import { getSourceDef } from "@/features/sources/lib/registry";
import { sourceStatusId, sourceStatusLabel } from "./filters";
import type { FilterableSource, SourceStatusId } from "./filters";

const t = messages("sources");

const WATCH_TYPE_LABELS = {
  user: t("kindAccountLabel"),
  channel: t("kindChannelLabel"),
  group: t("kindGroupLabel"),
  playlist: t("kindPlaylistLabel"),
  board: t("kindBoardLabel"),
  cluster: t("kindClusterLabel"),
  feed: t("kindFeedLabel"),
  list: t("kindListLabel"),
} satisfies Record<WatchKind, string>;

/** What a watch follows, as the Type column and the inspector name it. */
export function watchTypeLabel(kind: WatchKind | undefined): string {
  return kind ? WATCH_TYPE_LABELS[kind] : t("kindAccountLabel");
}

export type SourceEntry =
  | { kind: "account"; row: AccountRow }
  | { kind: "watch"; row: WatchRow }
  | { kind: "folder"; row: WatchedFolderStatus };

export interface SourceTableRow extends FilterableSource {
  id: string;
  avatarUrl: string | null | undefined;
  items: number;
  lastSyncedAt: string | null;
  lastSyncedMs: number;
  statusLabel: string;
  model: CardModel;
  entry: SourceEntry;
}

function watchName(watch: WatchRow): string {
  if (watch.label) return watch.label;
  return watchHandleLabel(watch.handle, watch.kind);
}

type RemoteSourceEntry = Exclude<SourceEntry, { kind: "folder" }>;

function sourceRowName(entry: RemoteSourceEntry): string {
  if (entry.kind === "account") {
    if (entry.row.label) return entry.row.label;
    if (entry.row.handle) return `@${entry.row.handle}`;
    return getSourceDef(entry.row.source).label;
  }
  return watchName(entry.row);
}

function typeLabel(entry: RemoteSourceEntry): string {
  if (entry.kind === "account") return t("kindAccountLabel");
  return watchTypeLabel(entry.row.kind);
}

export function toFolderTableRow(status: WatchedFolderStatus): SourceTableRow {
  const imported = status.history.filter((item) => item.ok);
  const lastMs = imported[0]?.at ?? status.history[0]?.at ?? null;
  const statusId: SourceStatusId = !status.enabled
    ? "paused"
    : status.problem
      ? "failed"
      : "active";
  return {
    id: `folder:${status.id}`,
    kind: "folder",
    source: null,
    name: watchedFolderTitle(status),
    handle: null,
    avatarUrl: null,
    items: imported.length,
    lastSyncedAt: lastMs === null ? null : new Date(lastMs).toISOString(),
    lastSyncedMs: lastMs ?? Number.NEGATIVE_INFINITY,
    statusId,
    statusLabel: sourceStatusLabel(statusId),
    sourceLabel: status.remote
      ? remoteFolderService(status.remote.kind)
      : t("localLabel"),
    kindLabel:
      status.remote?.kind === "icloud-album"
        ? t("kindAlbumLabel")
        : t("kindFolderLabel"),
    model: cardModel(undefined),
    entry: { kind: "folder", row: status },
  };
}

export function toSourceTableRow(
  entry: RemoteSourceEntry,
  model: CardModel,
): SourceTableRow {
  const statusId = sourceStatusId(model.tone, model.connected);
  const lastSyncedAt = entry.row.sync?.lastSyncedAt ?? null;
  const continuation =
    entry.kind === "account" ? entry.row.sync.continuation : null;
  const lastSyncedMs = lastSyncedAt
    ? new Date(lastSyncedAt).getTime()
    : Number.NEGATIVE_INFINITY;
  return {
    id: entry.row.id,
    kind: entry.kind,
    source: entry.row.source,
    name: sourceRowName(entry),
    handle: entry.row.handle,
    avatarUrl: entry.row.avatarUrl,
    items: entry.row.sync?.knownCount ?? 0,
    lastSyncedAt,
    lastSyncedMs,
    statusId,
    statusLabel:
      statusId === "active" && continuation
        ? continuesLabel(continuation.at)
        : sourceStatusLabel(statusId),
    sourceLabel:
      entry.kind === "watch"
        ? watchSourceName(entry.row.source)
        : getSourceDef(entry.row.source).label,
    kindLabel: typeLabel(entry),
    model,
    entry,
  };
}
