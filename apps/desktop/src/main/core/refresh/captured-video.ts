import { mkdtemp, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { RawJson } from "@pond/schema/raw";
import log from "electron-log/main.js";
import { DownloadSizeError, fetchDownload } from "../../lib/download-transfer";
import type {
  MediaFetcher,
  TransferOptions,
} from "../../lib/download-transfer";
import type { DownloadedVideoItem, DownloadedVideos } from "./yt-dlp";

/** A manual download can be a long clip, so it gets more room than ingest's 50 MB media cap. */
const MAX_VIDEO_BYTES = 500 * 1024 * 1024;

/**
 * `none`: the Capture holds no video link. `transient`: a retry may work.
 * `permanent`: the link is gone, expired, or points at something other than a video.
 * `oversized`: the video is over the size limit, so only a higher limit makes it worth retrying.
 */
export type CapturedVideoMiss =
  | "none"
  | "transient"
  | "permanent"
  | "oversized";

export type CapturedVideoResult =
  | DownloadedVideos
  | { ok: false; reason: CapturedVideoMiss };

interface DownloadCapturedVideosArgs extends TransferOptions {
  rawJson: RawJson | null;
  fetcher?: MediaFetcher;
  /** The source's size cap in bytes; defaults to the ingest safety cap. */
  maxBytes?: number;
}

const VIDEO_EXTENSIONS = new Map([
  ["video/mp4", ".mp4"],
  ["video/webm", ".webm"],
  ["video/quicktime", ".mov"],
  ["video/x-m4v", ".m4v"],
]);

/**
 * Downloads the video files a harvest already found in the Capture, in
 * Capture order. Every video must arrive, so file indexes keep matching the
 * Capture's media the way yt-dlp's playlist order does.
 */
export async function downloadCapturedVideos(
  args: DownloadCapturedVideosArgs,
): Promise<CapturedVideoResult> {
  const urls = walkCaptureMedia(args.rawJson?.capture)
    .filter((media) => media.type === "video")
    .map((media) => media.url);
  if (urls.length === 0) return { ok: false, reason: "none" };

  const dir = await mkdtemp(join(tmpdir(), "pond-captured-video-"));
  const cleanup = async () => {
    await rm(dir, { recursive: true, force: true });
  };
  try {
    const items: Array<DownloadedVideoItem> = [];
    for (let index = 0; index < urls.length; index++) {
      const url = urls[index];
      if (!url) continue;
      const fetched = await fetchVideo(
        url,
        index,
        urls.length,
        join(dir, `download-${index}`),
        args,
      );
      if ("miss" in fetched) {
        log.info("[pond captured-video] no video", {
          url,
          miss: fetched.miss,
        });
        await cleanup();
        return { ok: false, reason: fetched.miss };
      }
      const path = join(
        dir,
        `video-${index}${extensionFor(fetched.mimeType, url)}`,
      );
      await rename(fetched.path, path);
      items.push({
        path,
        mimeType: fetched.mimeType,
        size: fetched.size,
        infoJson: null,
        posterPath: null,
        posterMimeType: null,
        subtitles: [],
      });
    }
    return { ok: true, items, cleanup };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function fetchVideo(
  url: string,
  index: number,
  count: number,
  destination: string,
  args: DownloadCapturedVideosArgs,
): Promise<
  | { path: string; size: number; mimeType: string }
  | { miss: Exclude<CapturedVideoMiss, "none"> }
> {
  let result: Awaited<ReturnType<typeof fetchDownload>>;
  try {
    result = await fetchDownload({
      url,
      destination,
      fileIndex: index + 1,
      fileCount: count,
      maxBytes: args.maxBytes ?? MAX_VIDEO_BYTES,
      signal: args.signal,
      reportActivity: args.reportActivity,
      fetcher: args.fetcher,
    });
  } catch (error) {
    if (args.signal?.aborted) throw error;
    log.warn("[pond captured-video] fetch failed", url, error);
    return {
      miss: error instanceof DownloadSizeError ? "oversized" : "transient",
    };
  }
  const { response, file } = result;
  if (!file) return { miss: missForStatus(response.status) };
  const mimeType = response.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  /** A harvest that only saw a `blob:` player stores the poster under the video entry. */
  if (!mimeType?.startsWith("video/")) return { miss: "permanent" };
  return { path: file.path, size: file.size, mimeType };
}

/** Signed CDN links answer 403 once they expire, which no retry fixes. */
function missForStatus(status: number): Exclude<CapturedVideoMiss, "none"> {
  if (status === 408 || status === 425 || status === 429 || status >= 500) {
    return "transient";
  }
  return "permanent";
}

function extensionFor(mimeType: string, url: string): string {
  const known = VIDEO_EXTENSIONS.get(mimeType);
  if (known) return known;
  const fromUrl = extname(new URL(url).pathname).toLowerCase();
  return fromUrl || ".mp4";
}
