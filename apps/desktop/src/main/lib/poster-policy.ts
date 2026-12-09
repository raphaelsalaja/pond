import type { SaveFile } from "@pond/schema/db";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { RawJson } from "@pond/schema/raw";
import { isVideoFile } from "@shared/media-index";

export { posterFilename, videoFilename } from "@shared/save-file-names";

export type PosterWrite = {
  kind: "poster";
  filename: string;
  bytes: Buffer;
  mimeType: string;
  width?: number;
  height?: number;
  sourceUrl?: string;
};

type MediaDims = Pick<SaveFile, "width" | "height">;

export function hasMediaDims(
  dims: MediaDims | null | undefined,
): dims is { width: number; height: number } {
  return (
    dims !== null &&
    dims !== undefined &&
    dims.width !== null &&
    dims.width !== undefined &&
    dims.height !== null &&
    dims.height !== undefined &&
    Number.isFinite(dims.width) &&
    Number.isFinite(dims.height) &&
    dims.width > 0 &&
    dims.height > 0
  );
}

export { usesPlatformPoster } from "@shared/poster-policy";

export function videoPosterSlots(files: ReadonlyArray<SaveFile>) {
  const videos = files.filter(isVideoFile);
  const posters = files.filter((f) => f.kind === "poster");
  return { videos, posters };
}

/**
 * How far a poster's aspect may drift from its video's before it counts as the
 * wrong picture. A landscape thumbnail on a portrait Short is about 3x off; a
 * 4:5 feed cover on a 9:16 reel (1.42x) or a 4:3 frame of a 16:9 video (1.33x)
 * stays, since those are crops of the right picture.
 */
const POSTER_ASPECT_TOLERANCE = 1.5;

/** False when either side has no dimensions, since the aspect is then unknown. */
export function posterAspectMismatch(
  video: MediaDims,
  poster: MediaDims,
): boolean {
  if (!hasMediaDims(video) || !hasMediaDims(poster)) return false;
  const drift = (poster.width / poster.height) * (video.height / video.width);
  return Math.max(drift, 1 / drift) >= POSTER_ASPECT_TOLERANCE;
}

/** Video slots with no poster, or with a poster whose aspect disagrees with the video. */
export function posterRepairIndexes(
  files: ReadonlyArray<SaveFile>,
): Array<number> {
  const { videos, posters } = videoPosterSlots(files);
  const indexes: Array<number> = [];
  for (let index = 0; index < videos.length; index += 1) {
    const video = videos[index];
    if (!video) continue;
    const poster = posters[index];
    if (!poster || posterAspectMismatch(video, poster)) indexes.push(index);
  }
  return indexes;
}

export function needsPosterRepair(files: ReadonlyArray<SaveFile>): boolean {
  return posterRepairIndexes(files).length > 0;
}

export function platformPosterUrl(
  rawJson: RawJson | null | undefined,
  index = 0,
): string | null {
  if (!rawJson) return null;
  if (index === 0 && rawJson.ytdlp?.thumbnail) return rawJson.ytdlp.thumbnail;

  const videos = walkCaptureMedia(rawJson.capture).filter(
    (entry) => entry.type === "video",
  );
  const captured = videos[index]?.posterUrl;
  if (captured) return captured;
  if (index !== 0 || videos.length > 1) return null;

  const media = rawJson.capture?.media ?? [];
  for (const entry of media) {
    if (entry.posterUrl) return entry.posterUrl;
  }
  for (const entry of media) {
    if (
      entry.type !== "video" &&
      /ytimg\.com|i\.ytimg\.com|ggpht\.com/i.test(entry.url)
    ) {
      return entry.url;
    }
  }
  return null;
}

const IMAGE_EXTENSIONS = /\.(jpe?g|png|webp|avif|gif)$/i;

function isImageUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    return IMAGE_EXTENSIONS.test(new URL(url).pathname);
  } catch {
    return false;
  }
}

export function remotePosterUrl(
  rawJson: RawJson | null | undefined,
  mediaUrl: string | null | undefined,
): string | null {
  const videos = walkCaptureMedia(rawJson?.capture).filter(
    (m) => m.type === "video",
  );
  if (videos.length === 0) return null;
  for (const m of videos) {
    if (m.posterUrl) return m.posterUrl;
  }
  if (rawJson?.ytdlp?.thumbnail) return rawJson.ytdlp.thumbnail;
  for (const m of videos) {
    if (isImageUrl(m.url)) return m.url;
  }
  return isImageUrl(mediaUrl) ? mediaUrl : null;
}

export interface RemotePosterTarget {
  index: number;
  url: string;
}

/**
 * One poster per captured video, numbered by its place among the videos (not
 * among all post media), the same slots `platformPosterUrl`,
 * `posterRepairIndexes` and the viewer use.
 */
export function remotePosterTargets(
  rawJson: RawJson | null | undefined,
  mediaUrl: string | null | undefined,
): Array<RemotePosterTarget> {
  const videos = walkCaptureMedia(rawJson?.capture)
    .filter((media) => media.type === "video")
    .map((media, index) => ({ media, index }));
  if (videos.length === 0) return [];
  if (videos.length === 1) {
    const url = remotePosterUrl(rawJson, mediaUrl);
    return url ? [{ index: 0, url }] : [];
  }

  const targets: Array<RemotePosterTarget> = [];
  for (const { media, index } of videos) {
    const url = media.posterUrl ?? (isImageUrl(media.url) ? media.url : null);
    if (url) targets.push({ index, url });
  }

  if (!targets.some((target) => target.index === 0)) {
    const primary = rawJson?.ytdlp?.thumbnail ?? mediaUrl;
    if (isImageUrl(primary)) targets.unshift({ index: 0, url: primary });
  }
  return targets;
}
