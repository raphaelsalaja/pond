import type { ImportMediaKind, ImportScope, Source } from "@pond/schema/db";
import { messages } from "@shared/i18n";
import { importScopeOptions } from "@shared/import-scope";
import type { ImportCollectionKind } from "@shared/import-scope";
import type { OkResult } from "@shared/query-contracts-shared";
import { refetchAccounts } from "@/features/sources/hooks/use-accounts";
import { syncMonitor } from "@/features/sources/state/sync-monitor";

const t = messages("sources");

const MEDIA_KIND_LABELS = {
  image: t("mediaImagesLabel"),
  video: t("mediaVideosLabel"),
  text: t("mediaTextPostsLabel"),
} satisfies Record<ImportMediaKind, string>;

/** Each sentence about a collection kind is whole, so a translation can word it its own way. */
interface CollectionCopy {
  title: string;
  all: string;
  pick: string;
  loading: string;
  notFound: string;
  noMatch: string;
  /** Add to Folders, before any collection is picked where an empty pick means one default list. */
  folderPick: string;
  folderEach: string;
  folderDescription: (source: string) => string;
}

const COLLECTION_COPY = {
  board: {
    title: t("boardsTitle"),
    all: t("boardsAllLabel"),
    pick: t("boardsPickDescription"),
    loading: t("boardsLoadingMessage"),
    notFound: t("boardsNotFoundMessage"),
    noMatch: t("boardsNoMatchMessage"),
    folderPick: t("boardsFolderPickHint"),
    folderEach: t("boardsFolderEachHint"),
    folderDescription: (source) => t("boardsFolderDescription", { source }),
  },
  collection: {
    title: t("collectionsTitle"),
    all: t("collectionsAllLabel"),
    pick: t("collectionsPickDescription"),
    loading: t("collectionsLoadingMessage"),
    notFound: t("collectionsNotFoundMessage"),
    noMatch: t("collectionsNoMatchMessage"),
    folderPick: t("collectionsFolderPickHint"),
    folderEach: t("collectionsFolderEachHint"),
    folderDescription: (source) =>
      t("collectionsFolderDescription", { source }),
  },
  folder: {
    title: t("bookmarkFoldersTitle"),
    all: t("bookmarkFoldersAllLabel"),
    pick: t("bookmarkFoldersPickDescription"),
    loading: t("bookmarkFoldersLoadingMessage"),
    notFound: t("bookmarkFoldersNotFoundMessage"),
    noMatch: t("bookmarkFoldersNoMatchMessage"),
    folderPick: t("bookmarkFoldersFolderPickHint"),
    folderEach: t("bookmarkFoldersFolderEachHint"),
    folderDescription: (source) =>
      t("bookmarkFoldersFolderDescription", { source }),
  },
  playlist: {
    title: t("playlistsTitle"),
    all: t("playlistsAllLabel"),
    pick: t("playlistsPickDescription"),
    loading: t("playlistsLoadingMessage"),
    notFound: t("playlistsNotFoundMessage"),
    noMatch: t("playlistsNoMatchMessage"),
    folderPick: t("playlistsFolderPickHint"),
    folderEach: t("playlistsFolderEachHint"),
    folderDescription: (source) => t("playlistsFolderDescription", { source }),
  },
} satisfies Record<ImportCollectionKind, CollectionCopy>;

export function mediaKindLabel(kind: ImportMediaKind): string {
  return MEDIA_KIND_LABELS[kind];
}

export function collectionCopy(kind: ImportCollectionKind): CollectionCopy {
  return COLLECTION_COPY[kind];
}

/** Whether the Source offers any choice beyond importing everything. */
export function hasImportChoices(source: Source): boolean {
  const options = importScopeOptions(source);
  return (
    options.listKinds.length > 0 ||
    options.collections !== null ||
    options.mediaKinds.length > 0 ||
    options.since
  );
}

export function hasImportLists(source: Source): boolean {
  const options = importScopeOptions(source);
  return options.listKinds.length > 0 || options.collections !== null;
}

export function hasImportFilters(source: Source): boolean {
  const options = importScopeOptions(source);
  return options.mediaKinds.length > 0 || options.since;
}

export type SincePreset =
  | "any"
  | "today"
  | "month"
  | "quarter"
  | "half"
  | "year"
  | "custom";

const SINCE_PRESET_MONTHS = {
  month: 1,
  quarter: 3,
  half: 6,
  year: 12,
} satisfies Record<Exclude<SincePreset, "any" | "today" | "custom">, number>;

const SINCE_PRESETS = [
  { value: "any", label: t("sinceAnyLabel") },
  { value: "month", label: t("sinceMonthLabel") },
  { value: "quarter", label: t("sinceQuarterLabel") },
  { value: "half", label: t("sinceHalfLabel") },
  { value: "year", label: t("sinceYearLabel") },
  { value: "custom", label: t("sinceCustomLabel") },
] as const satisfies ReadonlyArray<{ value: SincePreset; label: string }>;

const SAVED_SINCE_PRESETS = [
  { value: "any", label: t("sinceAnyLabel") },
  { value: "today", label: t("sinceTodayLabel") },
  ...SINCE_PRESETS.slice(1),
] as const satisfies ReadonlyArray<{ value: SincePreset; label: string }>;

interface SinceCopy {
  title: string;
  description: string;
  presets: ReadonlyArray<{ value: SincePreset; label: string }>;
  /** Shown beside the title when some items have no date to compare. */
  info?: string;
  /** Names the info button beside the title. */
  infoLabel: string;
  /** Describes the date field, used when the preset is Custom Date. */
  dateDescription: string;
}

/** Sources without publish dates compare the day you saved an item, and can start from today. */
export function sinceCopy(source: Source): SinceCopy {
  const options = importScopeOptions(source);
  if (options.sinceDate === "saved") {
    const copy: SinceCopy = {
      title: t("savedSinceTitle"),
      description: t("savedSinceDescription"),
      presets: SAVED_SINCE_PRESETS,
      infoLabel: t("savedSinceAboutLabel"),
      dateDescription: t("savedSinceDateDescription"),
    };
    if (options.sincePageSize) {
      copy.info = t("savedSinceHint", { size: options.sincePageSize });
    }
    return copy;
  }
  return {
    title: t("postedSinceTitle"),
    description: t("postedSinceDescription"),
    presets: SINCE_PRESETS,
    info: t("postedSinceHint"),
    infoLabel: t("postedSinceAboutLabel"),
    dateDescription: t("postedSinceDateDescription"),
  };
}

/** The local `YYYY-MM-DD` a preset starts from; empty for any time or a custom date. */
export function sinceForPreset(preset: SincePreset, now = new Date()): string {
  if (preset === "any" || preset === "custom") return "";
  if (preset === "today") return localDay(now);
  const start = new Date(
    now.getFullYear(),
    now.getMonth() - SINCE_PRESET_MONTHS[preset],
    now.getDate(),
  );
  return localDay(start);
}

/** A date as the local `YYYY-MM-DD` the scope stores. */
export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export async function saveImportScope(input: {
  accountId: string;
  source: Source;
  scope: ImportScope;
  start: boolean;
}): Promise<OkResult> {
  const result = await window.pond.query("accounts.setImportScope", {
    accountId: input.accountId,
    scope: input.scope,
    start: input.start,
  });
  if (!result.ok) return result;
  if (input.start) startImportSync(input.accountId, input.source);
  await refetchAccounts();
  return { ok: true };
}

export function startImportSync(accountId: string, source: Source): void {
  syncMonitor.seed(accountId, source, { connected: true });
  void window.pond.syncRunNow(accountId);
}
