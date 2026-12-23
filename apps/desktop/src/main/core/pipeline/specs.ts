import { OPS } from "@pond/schema/db";
import type { Op, Save, Source } from "@pond/schema/db";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { RawJson } from "@pond/schema/raw";
import { profileHandleFromUrl } from "@pond/schema/sources";
import { rendersPostCard } from "@shared/save-file-names";

const UNIVERSAL_SPEC: ReadonlyArray<Op> = OPS;

const MAX_ATTEMPTS = {
  harvest_metadata: 5,
  capture_tweet: 4,
  render_text_cover: 3,
  /* Generated cards and CDN media can stay inside a rate-limit window past the 5-attempt hour; 7 attempts stretches coverage to roughly 13 hours. */
  fetch_blobs: 7,
  archive_page: 3,
  fetch_video_ytdlp: 3,
  ensure_poster: 4,
  fetch_avatar: 3,
  finalize: 5,
} satisfies Record<Op, number>;

export function maxAttemptsFor(op: Op): number {
  return MAX_ATTEMPTS[op];
}

export function planOps(source: Source, url?: string): ReadonlyArray<Op> {
  if (source === "local") {
    return [];
  }
  if (source === "web") {
    return [
      "harvest_metadata",
      "fetch_avatar",
      "render_text_cover",
      "fetch_blobs",
      "archive_page",
      "finalize",
    ];
  }
  if (source === "github") {
    return UNIVERSAL_SPEC.filter(
      (op) =>
        op !== "capture_tweet" &&
        op !== "archive_page" &&
        op !== "fetch_video_ytdlp",
    );
  }
  if (rendersPostCard(source)) {
    const profile = url ? profileHandleFromUrl(source, url) !== null : false;
    return UNIVERSAL_SPEC.filter(
      (op) =>
        op !== "archive_page" &&
        (profile ? op !== "capture_tweet" : op !== "render_text_cover"),
    );
  }
  return UNIVERSAL_SPEC.filter(
    (op) => op !== "capture_tweet" && op !== "archive_page",
  );
}

export type CaptureField =
  | "author"
  | "description"
  | "mediaUrl"
  | "sourceId"
  | "title"
  | "capture.author.avatarUrl"
  | "capture.author.handle"
  | "capture.author.name"
  | "capture.duration"
  | "capture.id"
  | "capture.media"
  | "capture.metrics.comments"
  | "capture.metrics.likes"
  | "capture.metrics.replies"
  | "capture.metrics.retweets"
  | "capture.metrics.shares"
  | "capture.metrics.views"
  | "capture.publishedAt"
  | "capture.upstream.url";

interface CaptureExpectation {
  required: ReadonlyArray<CaptureField>;
  recommended: ReadonlyArray<CaptureField>;
}

export const CAPTURE_EXPECTATIONS = {
  twitter: {
    required: ["author"],
    recommended: [
      "title",
      "capture.publishedAt",
      "capture.metrics.likes",
      "capture.metrics.retweets",
      "capture.metrics.replies",
      "capture.author.avatarUrl",
    ],
  },
  instagram: {
    required: ["author", "capture.publishedAt"],
    recommended: [
      "capture.metrics.likes",
      "capture.metrics.comments",
      "capture.author.avatarUrl",
    ],
  },
  tiktok: {
    required: ["author", "capture.duration"],
    recommended: [
      "capture.metrics.likes",
      "capture.metrics.comments",
      "capture.metrics.shares",
      "capture.metrics.views",
      "capture.author.avatarUrl",
    ],
  },
  youtube: {
    required: ["title", "author", "capture.duration"],
    recommended: [
      "capture.metrics.views",
      "capture.metrics.likes",
      "capture.publishedAt",
      "capture.author.avatarUrl",
    ],
  },
  pinterest: {
    required: ["mediaUrl"],
    recommended: ["capture.author.handle", "capture.author.avatarUrl"],
  },
  arena: {
    required: ["capture.id"],
    recommended: [
      "capture.author.name",
      "capture.publishedAt",
      "capture.metrics.comments",
    ],
  },
  cosmos: {
    required: ["sourceId"],
    recommended: [
      "mediaUrl",
      "description",
      "author",
      "capture.media",
      "capture.upstream.url",
      "capture.author.avatarUrl",
    ],
  },
  reddit: {
    required: ["title"],
    recommended: [
      "author",
      "mediaUrl",
      "capture.publishedAt",
      "capture.metrics.likes",
      "capture.metrics.comments",
    ],
  },
  threads: {
    required: ["author"],
    recommended: [
      "title",
      "capture.publishedAt",
      "capture.metrics.likes",
      "capture.metrics.replies",
      "capture.author.avatarUrl",
    ],
  },
  github: {
    required: ["title"],
    recommended: ["description", "author", "capture.author.avatarUrl"],
  },
  substack: {
    required: ["title"],
    recommended: ["description", "author", "capture.publishedAt"],
  },
  tumblr: {
    required: ["author"],
    recommended: ["description", "mediaUrl", "capture.publishedAt"],
  },
  savee: {
    required: ["mediaUrl"],
    recommended: ["title", "author", "capture.upstream.url"],
  },
  behance: {
    required: ["title"],
    recommended: ["mediaUrl", "author", "capture.publishedAt"],
  },
  vimeo: {
    required: ["title"],
    recommended: ["author", "capture.publishedAt", "capture.media"],
  },
  dribbble: {
    required: ["mediaUrl"],
    recommended: ["title", "author", "capture.metrics.likes"],
  },
  unsplash: {
    required: ["mediaUrl"],
    recommended: ["title", "author", "capture.publishedAt"],
  },
  bluesky: {
    required: ["author"],
    recommended: [
      "description",
      "capture.publishedAt",
      "capture.author.avatarUrl",
    ],
  },
  marked: {
    required: ["mediaUrl"],
    recommended: ["title", "author", "capture.upstream.url"],
  },
  linkedin: {
    required: ["author"],
    recommended: [
      "description",
      "capture.publishedAt",
      "capture.author.avatarUrl",
    ],
  },
  facebook: {
    required: ["author"],
    recommended: [
      "description",
      "capture.publishedAt",
      "capture.author.avatarUrl",
    ],
  },
  mymind: { required: [], recommended: [] },
  web: {
    required: ["title"],
    recommended: ["description", "mediaUrl"],
  },
  local: { required: [], recommended: [] },
} satisfies Record<Source, CaptureExpectation>;

/** A post whose media are all images has no duration to wait for. */
export function requiredCaptureFields(
  save: Pick<Save, "source" | "rawJson">,
): ReadonlyArray<CaptureField> {
  const { required }: CaptureExpectation = CAPTURE_EXPECTATIONS[save.source];
  const photosOnly =
    walkCaptureMedia(save.rawJson?.capture).length > 0 &&
    countCaptureVideos(save.rawJson) === 0;
  return photosOnly
    ? required.filter((field) => field !== "capture.duration")
    : required;
}

/** Ingest downloads these Sources' videos from the links the harvest put in the Capture, not through yt-dlp. */
const CAPTURED_VIDEO_SOURCES: ReadonlySet<Source> = new Set([
  "threads",
  "pinterest",
]);

export function downloadsCapturedVideo(source: Source | null): boolean {
  return source !== null && CAPTURED_VIDEO_SOURCES.has(source);
}

/** yt-dlp reads a public Pinterest pin, but has no extractor for Threads. */
export function hasYtDlpExtractor(source: Source | null): boolean {
  return source !== "threads";
}

export function resolveYtDlpTarget(
  save: Pick<Save, "rawJson" | "source" | "url">,
): string | null {
  const upstreamUrl = save.rawJson?.capture?.upstream?.url;
  if (upstreamUrl) return upstreamUrl;
  if (downloadsCapturedVideo(save.source)) return null;
  return save.url;
}

const DIRECT_VIDEO_EXTENSIONS = new Set([".mp4", ".webm", ".mov", ".m4v"]);

/** Whether the media download can fetch the video itself. Any other video needs yt-dlp, which opens the post. */
export function hasDirectVideoExtension(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase();
    const dot = path.lastIndexOf(".");
    if (dot === -1) return false;
    return DIRECT_VIDEO_EXTENSIONS.has(path.slice(dot));
  } catch {
    return false;
  }
}

export function countCaptureVideos(rawJson: RawJson | null): number {
  return walkCaptureMedia(rawJson?.capture).filter((m) => m.type === "video")
    .length;
}

export function expectedVideoDownloads(
  save: Pick<Save, "mediaType" | "rawJson">,
): number {
  const fromCapture = countCaptureVideos(save.rawJson);
  if (fromCapture > 0) return fromCapture;
  return save.mediaType === "video" ? 1 : 0;
}
