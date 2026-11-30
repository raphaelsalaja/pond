import {
  DEFAULT_IMAGE_DOWNLOAD,
  DEFAULT_VIDEO_DOWNLOAD,
} from "@pond/schema/db";
import type {
  ImageDownloadSettings,
  Source,
  SourceOverrides,
  StoredImageDownload,
  StoredVideoDownload,
  VideoDownloadSettings,
} from "@pond/schema/db";
import type { JsonValue } from "@pond/schema/json";
import { EXTERNAL_SOURCE_IDS } from "@pond/schema/sources";
import type { ExternalSource } from "@pond/schema/sources";
import { z } from "zod";

const ALLOWED_HEIGHTS = new Set([
  144, 240, 360, 480, 720, 1080, 1440, 2160, 4320,
]);
const ALLOWED_FPS = new Set([24, 30, 60]);
const ALLOWED_LONG_EDGES = new Set([1024, 2048, 4096, 8192]);
const ALLOWED_SPLIT_MIN_MEDIA = new Set([2, 3, 4, 5, 10]);

const VIDEO_CODECS = ["h264", "hevc", "av1", "vp9", "any"] as const;
const AUDIO_CODECS = ["aac", "opus", "any"] as const;
const VIDEO_CONTAINERS = ["auto", "mp4", "mkv", "webm", "mov"] as const;
const SUBTITLE_MODES = ["off", "download", "embed"] as const;
const IMAGE_FORMATS = ["original", "jpeg", "png", "webp", "avif"] as const;

const StoredVideoSettingsSchema = z.object({
  autoDownload: z.boolean().optional().catch(undefined),
  maxHeight: z.number().nullish().catch(undefined),
  maxFps: z.number().nullish().catch(undefined),
  videoCodec: z.enum(VIDEO_CODECS).optional().catch(undefined),
  audioCodec: z.enum(AUDIO_CODECS).optional().catch(undefined),
  container: z.enum(VIDEO_CONTAINERS).optional().catch(undefined),
  maxFileSizeMb: z.number().nullish().catch(undefined),
  subtitles: z.enum(SUBTITLE_MODES).optional().catch(undefined),
  subtitleLang: z.string().trim().min(1).optional().catch(undefined),
  embedMetadata: z.boolean().optional().catch(undefined),
  embedThumbnail: z.boolean().optional().catch(undefined),
  embedChapters: z.boolean().optional().catch(undefined),
  sponsorblockRemove: z.boolean().optional().catch(undefined),
});

const StoredImageSettingsSchema = z.object({
  maxLongEdge: z.number().nullish().catch(undefined),
  format: z.enum(IMAGE_FORMATS).optional().catch(undefined),
  quality: z.number().optional().catch(undefined),
  lossless: z.boolean().optional().catch(undefined),
  progressive: z.boolean().optional().catch(undefined),
  preserveMetadata: z.boolean().optional().catch(undefined),
  maxFileSizeMb: z.number().nullish().catch(undefined),
  splitPosts: z.boolean().optional().catch(undefined),
  splitMinMedia: z.number().optional().catch(undefined),
});

function snapToSet(
  value: number | null | undefined,
  set: Set<number>,
  fallback: number,
): number | null {
  if (value === null || value === undefined) return null;
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n <= 0) return null;
  if (set.has(n)) return n;
  let best = fallback;
  let bestDelta = Math.abs(best - n);
  for (const bucket of set) {
    const d = Math.abs(bucket - n);
    if (d < bestDelta) {
      best = bucket;
      bestDelta = d;
    }
  }
  return best;
}

export function normalizeVideo(
  input: z.input<typeof StoredVideoSettingsSchema>,
): VideoDownloadSettings {
  const stored = StoredVideoSettingsSchema.catch({}).parse(input);
  return {
    autoDownload: stored.autoDownload ?? false,
    maxHeight: snapToSet(stored.maxHeight, ALLOWED_HEIGHTS, 1080),
    maxFps: snapToSet(stored.maxFps, ALLOWED_FPS, 60),
    videoCodec: stored.videoCodec ?? "h264",
    audioCodec: stored.audioCodec ?? "aac",
    container: stored.container ?? "auto",
    maxFileSizeMb: clampFilesize(stored.maxFileSizeMb, 10_000),
    subtitles: stored.subtitles ?? "off",
    subtitleLang: stored.subtitleLang ?? "en",
    embedMetadata: stored.embedMetadata ?? true,
    embedThumbnail: stored.embedThumbnail ?? false,
    embedChapters: stored.embedChapters ?? false,
    sponsorblockRemove: stored.sponsorblockRemove ?? false,
  };
}

export function normalizeImage(
  input: z.input<typeof StoredImageSettingsSchema>,
): ImageDownloadSettings {
  const stored = StoredImageSettingsSchema.catch({}).parse(input);
  return {
    maxLongEdge: snapToSet(stored.maxLongEdge, ALLOWED_LONG_EDGES, 2048),
    format: stored.format ?? "original",
    quality: clampQuality(stored.quality),
    lossless: stored.lossless ?? false,
    progressive: stored.progressive ?? false,
    preserveMetadata: stored.preserveMetadata ?? false,
    maxFileSizeMb: clampFilesize(stored.maxFileSizeMb, 1000),
    splitPosts: stored.splitPosts ?? false,
    splitMinMedia:
      snapToSet(stored.splitMinMedia, ALLOWED_SPLIT_MIN_MEDIA, 2) ?? 2,
  };
}

function clampQuality(q: number | null | undefined): number {
  const n = Math.floor(Number(q));
  if (!Number.isFinite(n)) return 80;
  return Math.min(100, Math.max(1, n));
}

function clampFilesize(
  mb: number | null | undefined,
  ceiling: number,
): number | null {
  if (mb === null || mb === undefined) return null;
  const n = Math.floor(Number(mb));
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.min(n, ceiling);
}

const StoredSourcesSchema = z
  .object({ sources: z.record(z.string(), z.unknown()).optional() })
  .catch({});

const EXTERNAL_SOURCES: ReadonlySet<string> = new Set(EXTERNAL_SOURCE_IDS);

function sourceOverrides<T>(
  stored: z.input<typeof StoredSourcesSchema> | null | undefined,
  schema: z.ZodType<Partial<T>>,
): SourceOverrides<T> {
  const sources = StoredSourcesSchema.parse(stored).sources;
  const out: SourceOverrides<T> = {};
  if (!sources) return out;
  for (const source of EXTERNAL_SOURCE_IDS) {
    if (!(source in sources)) {
      continue;
    }
    const parsed: Partial<T> = { ...schema.parse(sources[source] ?? {}) };
    for (const key in parsed) {
      if (parsed[key] === undefined) {
        delete parsed[key];
      }
    }
    out[source] = parsed;
  }
  return out;
}

export function videoSourceOverrides(
  stored: z.input<typeof StoredSourcesSchema> | null | undefined,
): SourceOverrides<VideoDownloadSettings> {
  return sourceOverrides(stored, StoredVideoSettingsSchema.catch({}));
}

export function imageSourceOverrides(
  stored: z.input<typeof StoredSourcesSchema> | null | undefined,
): SourceOverrides<ImageDownloadSettings> {
  return sourceOverrides(stored, StoredImageSettingsSchema.catch({}));
}

function isExternal(
  source: Source | null | undefined,
): source is ExternalSource {
  return (
    source !== null && source !== undefined && EXTERNAL_SOURCES.has(source)
  );
}

export function resolveVideo(
  global: VideoDownloadSettings,
  overrides: SourceOverrides<VideoDownloadSettings>,
  source: Source | null | undefined,
): VideoDownloadSettings {
  const override = isExternal(source) ? overrides[source] : undefined;
  return override ? normalizeVideo({ ...global, ...override }) : global;
}

export function resolveImage(
  global: ImageDownloadSettings,
  overrides: SourceOverrides<ImageDownloadSettings>,
  source: Source | null | undefined,
): ImageDownloadSettings {
  const override = isExternal(source) ? overrides[source] : undefined;
  return override ? normalizeImage({ ...global, ...override }) : global;
}

export interface DownloadConfig {
  videoDownload: VideoDownloadSettings;
  imageDownload: ImageDownloadSettings;
  videoSources: SourceOverrides<VideoDownloadSettings>;
  imageSources: SourceOverrides<ImageDownloadSettings>;
}

/** The serialized form, shared by `global.db` and the Library's `settings.json`. */
export interface StoredDownloads {
  video: StoredVideoDownload;
  image: StoredImageDownload;
}

const StoredSourcesFieldSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .catch(undefined);

/** Each kind falls back on its own, so one unreadable kind never resets the other. */
const LibraryDownloadsSchema = z.object({
  video: StoredVideoSettingsSchema.extend({ sources: StoredSourcesFieldSchema })
    .nullish()
    .catch(undefined),
  image: StoredImageSettingsSchema.extend({ sources: StoredSourcesFieldSchema })
    .nullish()
    .catch(undefined),
});

type DownloadsInput = z.input<typeof LibraryDownloadsSchema>;

export function readDownloadConfig(stored: DownloadsInput): DownloadConfig {
  return toDownloadConfig(stored);
}

/** Reads the `downloads` value of a Library's `settings.json`. */
export function parseLibraryDownloads(value: JsonValue): DownloadConfig {
  return toDownloadConfig(value);
}

function toDownloadConfig(value: DownloadsInput | JsonValue): DownloadConfig {
  const parsed = LibraryDownloadsSchema.catch({}).parse(value);
  return {
    videoDownload: normalizeVideo(parsed.video ?? DEFAULT_VIDEO_DOWNLOAD),
    imageDownload: normalizeImage(parsed.image ?? DEFAULT_IMAGE_DOWNLOAD),
    videoSources: videoSourceOverrides(parsed.video),
    imageSources: imageSourceOverrides(parsed.image),
  };
}

export function storeDownloadConfig(config: DownloadConfig): StoredDownloads {
  return {
    video: { ...config.videoDownload, sources: config.videoSources },
    image: { ...config.imageDownload, sources: config.imageSources },
  };
}

export function sameDownloadConfig(
  a: DownloadConfig,
  b: DownloadConfig,
): boolean {
  return (
    JSON.stringify(storeDownloadConfig(a)) ===
    JSON.stringify(storeDownloadConfig(b))
  );
}
