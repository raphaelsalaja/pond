import type { Source } from "./db";
import type { ListKind } from "./list-kinds";
import type { BrowserAgent } from "./session";
import type { ExternalSource } from "./sources/registry";
import type { WatchKind } from "./watches";

export type { WatchKind } from "./watches";

export type VideoCodec = "h264" | "hevc" | "av1" | "vp9" | "any";
export type AudioCodec = "aac" | "opus" | "any";
export type VideoContainer = "auto" | "mp4" | "mkv" | "webm" | "mov";
export type SubtitleMode = "off" | "download" | "embed";

export interface VideoDownloadSettings {
  autoDownload: boolean;
  maxHeight: number | null;
  maxFps: number | null;
  videoCodec: VideoCodec;
  audioCodec: AudioCodec;
  container: VideoContainer;
  maxFileSizeMb: number | null;
  subtitles: SubtitleMode;
  subtitleLang: string;
  embedMetadata: boolean;
  embedThumbnail: boolean;
  embedChapters: boolean;
  sponsorblockRemove: boolean;
}

export const DEFAULT_VIDEO_DOWNLOAD: VideoDownloadSettings = {
  autoDownload: false,
  maxHeight: 1080,
  maxFps: null,
  videoCodec: "h264",
  audioCodec: "aac",
  container: "auto",
  maxFileSizeMb: 500,
  subtitles: "off",
  subtitleLang: "en",
  embedMetadata: true,
  embedThumbnail: false,
  embedChapters: false,
  sponsorblockRemove: false,
};

export type ImageFormat = "original" | "jpeg" | "png" | "webp" | "avif";

export interface ImageDownloadSettings {
  maxLongEdge: number | null;
  format: ImageFormat;
  quality: number;
  lossless: boolean;
  progressive: boolean;
  preserveMetadata: boolean;
  maxFileSizeMb: number | null;
  splitPosts: boolean;
  /** Fewest images or videos a post needs before auto-split or Split Existing Saves splits it. The Split Into Saves menu item ignores it. */
  splitMinMedia: number;
}

export const DEFAULT_IMAGE_DOWNLOAD: ImageDownloadSettings = {
  maxLongEdge: 2048,
  format: "original",
  quality: 80,
  lossless: false,
  progressive: false,
  preserveMetadata: false,
  maxFileSizeMb: 10,
  splitPosts: false,
  splitMinMedia: 2,
};

export type SourceOverrides<T> = Partial<Record<ExternalSource, Partial<T>>>;

export type StoredVideoDownload = VideoDownloadSettings & {
  sources?: SourceOverrides<VideoDownloadSettings>;
};

export type StoredImageDownload = ImageDownloadSettings & {
  sources?: SourceOverrides<ImageDownloadSettings>;
};

/** A named list on a Source that an Account can import on its own, such as a Pinterest board. */
export interface ImportCollection {
  id: string;
  name: string;
}

/** What a save holds once captured; `text` is a post with no image or video. */
export const IMPORT_MEDIA_KINDS = ["image", "video", "text"] as const;
export type ImportMediaKind = (typeof IMPORT_MEDIA_KINDS)[number];

/** What an Account sync imports. An omitted part imports everything it covers. */
export interface ImportScope {
  listKinds?: Array<ListKind>;
  /** Narrows the saved list to these collections. */
  collections?: Array<ImportCollection>;
  mediaKinds?: Array<ImportMediaKind>;
  /** Local calendar day (`YYYY-MM-DD`); posts published before it are skipped. */
  since?: string;
  /** Picked collections file under their Source unless this is false; with none picked, true files every collection. */
  addToFolders?: boolean;
}

export interface SyncContinuation {
  /** ISO timestamp from which the Source has room for more requests. */
  at: string;
  /** The walk is a Fetch Older Saves, which also imports deleted saves again. */
  full: boolean;
  /** Source ID the last part of the walk began with; beginning there again means it isn't getting further. */
  first: string | null;
  /** Posts already saved that the walk has read so far. More than the Library holds means the list is repeating. */
  reread: number;
  /** Times in a row that nothing came back when Pond went to read on. */
  tries?: number;
}

export interface SourceSyncPrefs {
  lastSyncedAt: string | null;
  lastError: string | null;
  highWaterMark: string | null;
  lastFullSyncAt: string | null;
  knownCount: number;
  /**
   * ISO timestamp while a run is in flight; still set at startup means the previous run was interrupted.
   * @see recoverInterruptedSyncs
   */
  runningSince: string | null;
  /** @deprecated Read only for X Accounts saved before `importScope`; use `importScope.listKinds`. */
  syncLikes?: boolean;
  /** Where an unfinished list backfill continues, so a list too long for one run still reaches its end. */
  resumeCursor?: string | null;
  /**
   * The place a fetch for new posts left. While it equals `resumeCursor`, a walk of the whole list starts at the top.
   * Holds the place itself because Pond 2.12.10 and older replace `resumeCursor` without touching this.
   */
  newPostsCursor?: string | null;
  /** Set while Pond waits to read the rest of a list on its own, from `resumeCursor`. */
  continuation?: SyncContinuation | null;
  /** Omitted means everything, which is how Accounts connected before scoped imports keep syncing. */
  importScope?: ImportScope;
  /** True on a newly connected Account until you confirm what to import. Sync waits while it is set. */
  importPending?: boolean;
  /** Pond Folder id per collection id, so renaming a Folder doesn't make sync create another. */
  collectionFolders?: Record<string, string>;
  /** Last time every collection was read to its end, which is the only way to find old saves moved into one. */
  lastCollectionCheckAt?: string | null;
  /** Set by the first read of every collection to its end since saves in no collection began filing into the Source's Folder; until then, the next run reads them all. */
  uncollectedFiledAt?: string | null;
  /** Last time the feeds of publications you subscribe to were read; posts published after it are new. */
  lastSubscriptionCheckAt?: string | null;
  /** Set once synced posts have their links written back from a full read; posts synced before then lost them. */
  tweetLinksRepairedAt?: string | null;
  /** Skipped by scheduled fetches; Fetch New Saves still runs it. */
  paused?: boolean;
  /** Replaces the global interval for this source. Omitted follows the global schedule. */
  intervalHours?: number;
  incoming?: IncomingSaveRule;
}

/** Where saves new to the library from one source are filed as they arrive. */
export interface IncomingSaveRule {
  folderId?: string;
  tags?: Array<string>;
}

export const DEFAULT_SOURCE_SYNC_PREFS: SourceSyncPrefs = {
  lastSyncedAt: null,
  lastError: null,
  highWaterMark: null,
  lastFullSyncAt: null,
  knownCount: 0,
  runningSince: null,
};

export interface ConnectedAccount {
  id: string;
  source: Source;
  handle: string | null;
  /**
   * Stable platform user id from identity cookies (twitter `twid`, instagram/threads `ds_user_id`);
   * matches a pushed session to an account when the handle can't be probed. Null when the platform has no such cookie.
   */
  identityKey: string | null;
  label: string | null;
  avatarUrl?: string | null;
  avatarCheckedAt?: string | null;
  /** The browser the session came from; Pond's windows present it so the Source sees one browser, not two. */
  browser?: BrowserAgent;
  addedAt: string;
  sync: SourceSyncPrefs;
}

export type SyncAccounts = Record<string, ConnectedAccount>;

export interface WatchedAccount {
  id: string;
  source: Source;
  handle: string;
  kind?: WatchKind;
  label: string | null;
  avatarUrl?: string | null;
  avatarCheckedAt?: string | null;
  via: string | null;
  addedAt: string;
  sync: SourceSyncPrefs;
}

export type SyncWatches = Record<string, WatchedAccount>;

export interface ThemeDef {
  accent: string;
  background: string;
  foreground: string;
  contrast: number;
}

export type ThemeAppearance = "system" | "light" | "dark";

export type TweetCover = "media" | "screenshot";

export const DEFAULT_SYNC_CRON = { enabled: true, intervalHours: 12 } as const;

export const CONTRAST_MIN = 0;
export const CONTRAST_MAX = 100;
export const CONTRAST_DEFAULT = 50;

export const DEFAULT_LIGHT_THEME: ThemeDef = {
  accent: "#0090FF",
  background: "#ffffff",
  foreground: "#1B1B1B",
  contrast: CONTRAST_DEFAULT,
};

export const DEFAULT_DARK_THEME: ThemeDef = {
  accent: "#0090FF",
  background: "#0A0A0A",
  foreground: "#EEEEEE",
  contrast: CONTRAST_DEFAULT,
};

export const DEFAULT_LIGHT_PRESET_ID = "light";
export const DEFAULT_DARK_PRESET_ID = "dark";

export const DEFAULT_APP_ICON = "aqua";

export interface WindowBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type SourceMetricDisplay = "card" | "chip";

export const DEFAULT_SOURCE_METRICS: Array<string> = [
  "itemsSynced",
  "successRate",
  "runsToday",
  "avgRun",
];
