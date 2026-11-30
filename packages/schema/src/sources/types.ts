export type SyncStrategy = "cursor" | "scroll" | "full" | "none";

export interface RateProfile {
  readonly minDelayMs: number;
  readonly jitterFraction: number;
  readonly maxPerWindow: number;
  readonly windowMs: number;
  readonly firstSyncSlowdown: number;
  readonly maxPerHour: number;
  readonly maxPerDay: number;
}

export interface SourceSyncConfig {
  readonly strategy: SyncStrategy;
  readonly rate: RateProfile;
}

export type SourceSyncOverride = {
  readonly strategy?: SyncStrategy;
  readonly rate?: Partial<RateProfile>;
};

/**
 * Where automatic ingest gets a Source's video files. The blob fetch runs
 * first and downloads any Capture video whose link ends in a video file
 * extension; yt-dlp only runs when no file came of that.
 */
type VideoDownloadPath =
  /** The Capture links the file itself, so only Download Videos Automatically reaches it. */
  | "direct"
  /** yt-dlp downloads from the Save's link or its upstream link. */
  | "yt-dlp"
  /** Some Captures link the file and some need yt-dlp. */
  | "direct-or-yt-dlp";

/** yt-dlp extras that need data only some platforms serve. */
export type VideoDownloadExtra = "chapters" | "subtitles" | "sponsorblock";

export type SourceVideoDownloads =
  | { readonly path: Extract<VideoDownloadPath, "direct"> }
  | {
      readonly path: Exclude<VideoDownloadPath, "direct">;
      readonly extras: ReadonlyArray<VideoDownloadExtra>;
    };

/** What a Source's Saves can hold, so its settings show only the download settings that reach them. */
export interface SourceDownloads {
  /** Captures carry images. Posters, avatars, and icons are sidecars the image settings never touch. */
  readonly images: boolean;
  /** One post can hold several images or videos, so Split applies. */
  readonly multiple: boolean;
  /** How its videos download. Absent when its Saves never hold a video. */
  readonly video?: SourceVideoDownloads;
}

export interface SourceDescriptor {
  readonly id: string;
  readonly label: string;
  readonly hosts: ReadonlyArray<string>;
  readonly urlPatterns: ReadonlyArray<RegExp>;
  /** Sources connect with a browser session, a public handle, or an API key. */
  readonly connect?: "session" | "handle" | "api-key";
  readonly sync?: SourceSyncOverride;
  readonly downloads: SourceDownloads;
}
