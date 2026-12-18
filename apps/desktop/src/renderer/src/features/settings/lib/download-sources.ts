import { descriptorFor } from "@pond/schema/sources";
import type { ExternalSource, SourceDownloads } from "@pond/schema/sources";
import { messages } from "@shared/i18n";
import type {
  DownloadSettings,
  ImageDownloadPrefs,
  VideoDownloadPrefs,
} from "@/features/settings/lib/section-types";

const t = messages("sources");

/** A type alias, not an interface, so it stays assignable to `SettingsValues`. */
type SourceLock = {
  followsGlobal: boolean;
};

export type VideoDownloadValues = VideoDownloadPrefs & SourceLock;
export type ImageDownloadValues = ImageDownloadPrefs & SourceLock;

/** Which download settings can reach a Source's Saves in automatic ingest. */
export interface DownloadControls {
  /** Resolution, format, and encoding. */
  images: boolean;
  /** Split Into Saves and Split Posts With. */
  split: boolean;
  /** Download Videos Automatically and Download Missing Videos. */
  videos: boolean;
  /** Quality, codecs, container, and file details, which only yt-dlp reads. */
  ytDlp: boolean;
  chapters: boolean;
  subtitles: boolean;
  sponsorblock: boolean;
}

/** The global Images and Videos pages cover every Source. */
export const ALL_DOWNLOAD_CONTROLS: DownloadControls = {
  images: true,
  split: true,
  videos: true,
  ytDlp: true,
  chapters: true,
  subtitles: true,
  sponsorblock: true,
};

function downloadControlsFor(downloads: SourceDownloads): DownloadControls {
  const { video } = downloads;
  const extras = video && video.path !== "direct" ? video.extras : [];
  return {
    images: downloads.images,
    split: downloads.multiple,
    videos: video !== undefined,
    ytDlp: video !== undefined && video.path !== "direct",
    chapters: extras.includes("chapters"),
    subtitles: extras.includes("subtitles"),
    sponsorblock: extras.includes("sponsorblock"),
  };
}

export function sourceDownloadControls(
  source: ExternalSource,
): DownloadControls {
  return downloadControlsFor(descriptorFor(source).downloads);
}

export function sourceSectionId(source: ExternalSource): string {
  return `sources-${source}`;
}

export function hasSourceOverrides(
  settings: DownloadSettings,
  source: ExternalSource,
): boolean {
  return (
    settings.videoDownloadSources[source] !== undefined ||
    settings.imageDownloadSources[source] !== undefined
  );
}

function followsGlobal(
  settings: DownloadSettings,
  source: ExternalSource | undefined,
): boolean {
  return source !== undefined && !hasSourceOverrides(settings, source);
}

export function videoDownloadValues(
  settings: DownloadSettings,
  source?: ExternalSource,
): VideoDownloadValues {
  const override = source ? settings.videoDownloadSources[source] : undefined;
  return {
    ...settings.videoDownload,
    ...override,
    followsGlobal: followsGlobal(settings, source),
  };
}

export function imageDownloadValues(
  settings: DownloadSettings,
  source?: ExternalSource,
): ImageDownloadValues {
  const override = source ? settings.imageDownloadSources[source] : undefined;
  return {
    ...settings.imageDownload,
    ...override,
    followsGlobal: followsGlobal(settings, source),
  };
}

/** One line for a source's row on the Sources page: whether it follows global, and what a custom source downloads. */
export function sourceDownloadSummary(
  settings: DownloadSettings,
  source: ExternalSource,
): string {
  if (!hasSourceOverrides(settings, source)) {
    return t("downloadUsesGlobalStatus");
  }
  const controls = sourceDownloadControls(source);
  const video = videoDownloadValues(settings, source);
  const image = imageDownloadValues(settings, source);
  if (controls.videos && video.autoDownload) {
    if (!controls.ytDlp) return t("downloadCustomVideosStatus");
    return video.maxHeight === null
      ? t("downloadCustomBestVideoStatus")
      : t("downloadCustomVideoLimitStatus", { height: video.maxHeight });
  }
  if (!controls.images) return t("downloadCustomVideosOffStatus");
  const size = image.maxLongEdge;
  if (controls.videos) {
    return size === null
      ? t("downloadCustomImagesOnlyFullStatus")
      : t("downloadCustomImagesOnlyLimitStatus", { size });
  }
  return size === null
    ? t("downloadCustomImagesFullStatus")
    : t("downloadCustomImagesLimitStatus", { size });
}

export function missingVideosDescription(count: number): string {
  if (count === 0) return t("missingVideosNoneDescription");
  return t("missingVideosDescription", { count });
}

export function queuedVideosTitle(queued: number): string {
  if (queued === 0) return t("queuedVideosNoneMessage");
  return t("queuedVideosMessage", { count: queued });
}
