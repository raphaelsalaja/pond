import { readFile, stat } from "node:fs/promises";
import { extname } from "node:path";
import type { NewSave, Save, Source } from "@pond/schema/db";
import type { CaptureMedia, RawJson, RawYtdlp } from "@pond/schema/raw";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { CAPTIONS_TRANSCRIPT_MODEL } from "@shared/derived-text";
import type { DownloadRequest } from "@shared/downloader-contracts";
import { isVideoFile } from "@shared/media-index";
import log from "electron-log/main.js";
import type { TransferOptions } from "../../../lib/download-transfer";
import { probeImageDims } from "../../../lib/image-process";
import { buildFirstFramePoster } from "../../../lib/poster-from-frame";
import {
  platformPosterUrl,
  posterFilename,
  usesPlatformPoster,
  videoFilename,
} from "../../../lib/poster-policy";
import type { PosterWrite } from "../../../lib/poster-policy";
import { probeVideoDims } from "../../../lib/video-dims";
import { persistSave } from "../../persist-save";
import { getVideoDownloadPrefs } from "../../prefs";
import {
  cuesToSubtitles,
  cuesToTranscript,
  parseCaptions,
} from "../../refresh/captions-transcript";
import { downloadCapturedVideos } from "../../refresh/captured-video";
import type { CapturedVideoMiss } from "../../refresh/captured-video";
import type { transcodeItems } from "../../refresh/download-transcode";
import { downloadVideo } from "../../refresh/yt-dlp";
import type {
  DownloadedVideoItem,
  DownloadedVideos,
} from "../../refresh/yt-dlp";
import type { downloadCaptions } from "../../refresh/yt-dlp-captions";
import { isAutoVideoBlockedByStorageGuard } from "../../storage-watcher";
import { noteSiteAnswered } from "../connection";
import { TerminalError, TransientError } from "../extractors/errors";
import { isInteractiveTask } from "../priority";
import {
  downloadsCapturedVideo,
  hasYtDlpExtractor,
  expectedVideoDownloads,
  resolveYtDlpTarget,
} from "../specs";
import { OversizedVideoError } from "../video-size-limit";
import { saveAuthorFrom, withYtdlpAuthor } from "../ytdlp-author";
import { readSave } from "./apply";
import type { WriteFileArgs } from "./apply";
import { fileSizeAfterMediaWrite } from "./media-file-size";

export interface FetchVideoPayload {
  requested?: boolean;
  priority?: string | undefined;
  download?: DownloadRequest | undefined;
}

export type VideoDownloadSave = Pick<
  Save,
  "source" | "url" | "accountId" | "author" | "mediaType" | "files" | "rawJson"
>;

interface FetchVideoRuntime {
  readSave: (saveId: string) => Promise<VideoDownloadSave | null>;
  getVideoDownloadPrefs: typeof getVideoDownloadPrefs;
  downloadVideo: typeof downloadVideo;
  downloadCapturedVideos: typeof downloadCapturedVideos;
  downloadCaptions: typeof downloadCaptions;
  isAutoVideoBlockedByStorageGuard: typeof isAutoVideoBlockedByStorageGuard;
  persistSave: typeof persistSave;
  transcodeItems: typeof transcodeItems;
}

const defaultRuntime: FetchVideoRuntime = {
  readSave,
  getVideoDownloadPrefs,
  downloadVideo,
  downloadCapturedVideos,
  /** Only Download dialog requests caption or convert, so these load on first use. */
  downloadCaptions: async (args) =>
    (await import("../../refresh/yt-dlp-captions")).downloadCaptions(args),
  isAutoVideoBlockedByStorageGuard,
  persistSave,
  transcodeItems: async (input) =>
    (await import("../../refresh/download-transcode")).transcodeItems(input),
};

export async function runFetchVideoYtdlp(
  saveId: string,
  payload: FetchVideoPayload = {},
  ctx?: TransferOptions,
  runtime: FetchVideoRuntime = defaultRuntime,
): Promise<void> {
  const save = await runtime.readSave(saveId);
  if (!save) return;

  if (payload.download) {
    await runRequestedDownload(saveId, save, payload.download, ctx, runtime);
    return;
  }

  if (
    !payload.requested &&
    !(await runtime.getVideoDownloadPrefs(save.source)).autoDownload
  ) {
    log.debug("[pond pipeline:fetch-video-ytdlp] auto download off, skipping", {
      saveId,
      source: save.source,
    });
    return;
  }

  const expected = expectedVideoDownloads(save);
  const existingVideos = (save.files ?? []).filter(isVideoFile);
  if (expected > 0 && existingVideos.length >= expected) {
    log.debug(
      "[pond pipeline:fetch-video-ytdlp] video files already present, skipping",
      { saveId, existing: existingVideos.length, expected },
    );
    return;
  }

  const target = resolveYtDlpTarget(save);
  if (!target && !downloadsCapturedVideo(save.source)) return;

  const captureMedia = readCaptureMedia(save.rawJson);
  if (!captureMedia?.some((m) => m.type === "video")) {
    log.debug(
      "[pond pipeline:fetch-video-ytdlp] no video media in capture, skipping",
      { saveId, kinds: captureMedia?.map((m) => m.type) ?? null },
    );
    return;
  }

  if (!payload.requested && runtime.isAutoVideoBlockedByStorageGuard()) {
    throw new TransientError(
      `fetch-video-ytdlp: storage guard blocking ${saveId}`,
    );
  }

  /** YouTube watch URLs share a playlist id; never expand those. Tweets with quoted/carousel clips must. */
  const allowPlaylist =
    expected > 1 && save.source !== "youtube" && save.source !== "pinterest";

  /** Only a bulk request keeps to the size limit; asking for a Save's own video overrides it. */
  const anySize = payload.requested === true && isInteractiveTask({ payload });
  const prefs = await runtime.getVideoDownloadPrefs(save.source);
  const limitMb = anySize ? null : prefs.maxFileSizeMb || null;

  log.info("[pond pipeline:fetch-video-ytdlp] downloading", {
    saveId,
    target,
    source: save.source,
    expected,
    allowPlaylist,
  });
  const dl = await fetchVideos(
    saveId,
    save,
    {
      target,
      allowPlaylist,
      expected,
      anySize,
      limitMb,
    },
    ctx,
    runtime,
  );

  try {
    ctx?.signal?.throwIfAborted();
    ctx?.reportActivity?.({ phase: "processing" });
    const newFiles: Array<WriteFileArgs> = [];

    for (let i = 0; i < dl.items.length; i++) {
      const item = dl.items[i];
      if (!item) continue;
      const files = await filesForItem(
        item,
        i,
        save.source,
        undefined,
        item.infoJson?.thumbnail ?? platformPosterUrl(save.rawJson, i),
      );
      if (!files) {
        throw new TransientError(
          `fetch-video-ytdlp: could not read produced file for ${saveId}`,
        );
      }
      newFiles.push(...files);
    }

    const primary = dl.items[0];
    const primaryDims = newFiles.find((f) => f.kind === "video");
    const patch: Partial<NewSave> = { mediaType: "video" };
    if (primaryDims?.width && primaryDims.height) {
      patch.width = primaryDims.width;
      patch.height = primaryDims.height;
    }
    if (primary?.infoJson) {
      const rawJson = mergeYtdlpInfo(save.rawJson, primary.infoJson);
      patch.rawJson = rawJson;
      if (!save.author) {
        const author = saveAuthorFrom(rawJson.capture);
        if (author) patch.author = author;
      }
    }
    ctx?.signal?.throwIfAborted();
    ctx?.reportActivity?.({ phase: "saving" });
    const replaceVideo = ["video", "poster"] as const;
    patch.fileSize = fileSizeAfterMediaWrite(
      save.files,
      newFiles,
      replaceVideo,
    );
    await runtime.persistSave(saveId, patch, {
      actorReason: "pipeline:fetch-video-ytdlp",
      replaceFilesWithKind: [...replaceVideo],
      newFiles,
    });
    log.info("[pond pipeline:fetch-video-ytdlp] wrote", {
      saveId,
      count: dl.items.length,
      bytes: dl.items.reduce((sum, item) => sum + item.size, 0),
    });
  } finally {
    await dl.cleanup();
  }
}

interface VideoTarget {
  /** The link yt-dlp reads; null when only the Capture's own video links can work. */
  target: string | null;
  allowPlaylist: boolean;
  expected: number;
  request?: DownloadRequest;
  anySize?: boolean;
  /** The source's size cap in MB, null when the download may be any size. */
  limitMb?: number | null;
}

/**
 * yt-dlp downloads most Sources. Where it has no extractor, the video links
 * the harvest captured are the only way in, and a link yt-dlp reports as
 * unsupported fails for good instead of burning retries.
 */
async function fetchVideos(
  saveId: string,
  save: VideoDownloadSave,
  video: VideoTarget,
  ctx: TransferOptions | undefined,
  runtime: FetchVideoRuntime,
): Promise<DownloadedVideos> {
  /** A captured file is the whole video as posted, so a section or audio-only download still needs yt-dlp. */
  const capturedFits =
    !video.request ||
    (video.request.mode === "video" && video.request.range === null);
  const fetchCaptured = () => {
    const args: Parameters<typeof downloadCapturedVideos>[0] = {
      rawJson: save.rawJson,
    };
    if (video.limitMb) args.maxBytes = video.limitMb * 1024 * 1024;
    if (ctx?.signal) args.signal = ctx.signal;
    if (ctx?.reportActivity) args.reportActivity = ctx.reportActivity;
    return runtime.downloadCapturedVideos(args);
  };

  /** The Download dialog's quality choices only reach yt-dlp. */
  const capturedFirst = video.request
    ? !hasYtDlpExtractor(save.source)
    : downloadsCapturedVideo(save.source);
  if (capturedFirst && capturedFits) {
    const captured = await fetchCaptured();
    if (captured.ok) return captured;
    if (captured.reason !== "none" || !video.target) {
      throw capturedMissError(saveId, captured.reason, video.limitMb);
    }
  }
  if (!video.target) throw unsupportedError(saveId);

  const args: Parameters<typeof downloadVideo>[0] = {
    url: video.target,
    source: save.source,
    accountId: save.accountId,
    allowPlaylist: video.allowPlaylist,
    expectedCount: video.expected,
  };
  if (video.request) args.request = video.request;
  if (video.anySize) args.anySize = true;
  if (ctx?.signal) args.signal = ctx.signal;
  if (ctx?.reportActivity) args.reportActivity = ctx.reportActivity;
  const startedAt = Date.now();
  const dl = await runtime.downloadVideo(args);
  if (dl.ok) {
    noteSiteAnswered(startedAt, video.target);
    return dl;
  }
  if (dl.reason === "failed") {
    throw new TransientError(
      `fetch-video-ytdlp: no video produced for ${saveId}`,
    );
  }
  if (dl.reason === "oversized") {
    throw new OversizedVideoError(saveId, dl.limitMb);
  }
  if (!capturedFirst && capturedFits) {
    const captured = await fetchCaptured();
    if (captured.ok) return captured;
    if (captured.reason === "oversized" || captured.reason === "transient") {
      throw capturedMissError(saveId, captured.reason, video.limitMb);
    }
  }
  throw unsupportedError(saveId);
}

function unsupportedError(saveId: string): TerminalError {
  return new TerminalError(
    `fetch-video-ytdlp: yt-dlp can't download this link for ${saveId}`,
  );
}

function capturedMissError(
  saveId: string,
  reason: CapturedVideoMiss,
  limitMb?: number | null,
): TransientError | TerminalError {
  if (reason === "oversized") {
    if (limitMb) return new OversizedVideoError(saveId, limitMb);
    /** With no limit set, raising one can't help, and an OversizedVideoError would be retried forever. */
    return new TerminalError(
      `fetch-video-ytdlp: captured video is too big to download for ${saveId}`,
    );
  }
  if (reason === "transient") {
    return new TransientError(
      `fetch-video-ytdlp: captured video not reachable yet for ${saveId}`,
    );
  }
  if (reason === "none") {
    return new TerminalError(
      `fetch-video-ytdlp: no video link in the capture for ${saveId}`,
    );
  }
  /** Signed CDN links expire, so a fresh harvest is the way back. */
  return new TerminalError(
    `fetch-video-ytdlp: captured video link expired or unavailable for ${saveId}`,
  );
}

async function runRequestedDownload(
  saveId: string,
  save: VideoDownloadSave,
  request: DownloadRequest,
  ctx: TransferOptions | undefined,
  runtime: FetchVideoRuntime,
): Promise<void> {
  const target =
    resolveYtDlpTarget(save) ??
    (hasYtDlpExtractor(save.source) ? save.url : null);
  if (request.mode === "transcript") {
    if (!target) {
      throw new TerminalError(
        `fetch-video-ytdlp: no link to download ${saveId}`,
      );
    }
    await runCaptionsDownload(saveId, save, target, request, ctx, runtime);
    return;
  }

  const expected = Math.max(1, expectedVideoDownloads(save));
  const allowPlaylist =
    expected > 1 && save.source !== "youtube" && save.source !== "pinterest";
  log.info("[pond pipeline:fetch-video-ytdlp] requested download", {
    saveId,
    target,
    mode: request.mode,
    maxHeight: request.maxHeight,
    range: request.range,
    container: request.container,
    fps: request.fps,
    compression: request.compression,
  });
  const dl = await fetchVideos(
    saveId,
    save,
    { target, allowPlaylist, expected, request },
    ctx,
    runtime,
  );

  let converted: Awaited<ReturnType<typeof transcodeItems>> | null = null;
  try {
    ctx?.signal?.throwIfAborted();
    ctx?.reportActivity?.({ phase: "processing" });
    converted = await runtime.transcodeItems({
      items: dl.items,
      request,
      signal: ctx?.signal,
    });
    const files = save.files ?? [];
    const hasVideo = files.some(isVideoFile);
    const hasPoster = files.some((file) => file.kind === "poster");
    const audio = request.mode === "audio";
    const gif = request.container === "gif";
    /** A clip of something already saved sits beside the full video rather than replacing it. */
    const addsBeside = !audio && (gif || Boolean(request.range)) && hasVideo;

    const newFiles: Array<WriteFileArgs> = [];
    for (let i = 0; i < converted.items.length; i++) {
      const item = converted.items[i];
      if (!item) continue;
      const ext = extname(item.path).toLowerCase();
      const plan: ItemPlan = audio
        ? {
            kind: "audio",
            filename: clipFilename(request, i, ext, "audio"),
            poster: hasPoster ? "none" : "platform",
          }
        : gif
          ? {
              kind: "image",
              filename: clipFilename(request, i, ext, "clip"),
              poster: hasPoster ? "none" : "platform",
            }
          : {
              kind: "video",
              filename: addsBeside
                ? clipFilename(request, i, ext, "clip")
                : videoFilename(i, ext || ".mp4"),
              poster: addsBeside ? "none" : "auto",
            };
      const produced = await filesForItem(
        item,
        i,
        save.source,
        plan,
        item.infoJson?.thumbnail ?? platformPosterUrl(save.rawJson, i),
      );
      if (!produced) {
        throw new TransientError(
          `fetch-video-ytdlp: could not read produced file for ${saveId}`,
        );
      }
      newFiles.push(...produced);
    }

    const patch: Partial<NewSave> = {};
    if (gif) {
      if (!hasVideo) patch.mediaType = "image";
    } else if (!audio) {
      patch.mediaType = "video";
      const dims = newFiles.find((file) => file.kind === "video");
      if (!addsBeside && dims?.width && dims.height) {
        patch.width = dims.width;
        patch.height = dims.height;
      }
    } else if (!hasVideo) {
      patch.mediaType = "audio";
    }
    applyYtdlpInfo(save, dl.items[0]?.infoJson ?? null, patch);

    ctx?.signal?.throwIfAborted();
    ctx?.reportActivity?.({ phase: "saving" });
    const replace: Array<WriteFileArgs["kind"]> = audio
      ? ["audio"]
      : addsBeside || gif
        ? []
        : ["video", "poster"];
    patch.fileSize = fileSizeAfterMediaWrite(save.files, newFiles, replace);
    await runtime.persistSave(saveId, patch, {
      actorReason: "pipeline:fetch-video-ytdlp",
      replaceFilesWithKind: replace,
      newFiles,
    });
  } finally {
    await converted?.cleanup();
    await dl.cleanup();
  }
}

async function runCaptionsDownload(
  saveId: string,
  save: VideoDownloadSave,
  target: string,
  request: DownloadRequest,
  ctx: TransferOptions | undefined,
  runtime: FetchVideoRuntime,
): Promise<void> {
  ctx?.reportActivity?.({ phase: "harvesting" });
  const args: Parameters<typeof downloadCaptions>[0] = {
    url: target,
    source: save.source,
    accountId: save.accountId,
    lang: request.subtitleLang,
  };
  if (ctx?.signal) args.signal = ctx.signal;
  const captions = await runtime.downloadCaptions(args);
  if (!captions) {
    throw new TerminalError(`fetch-video-ytdlp: no captions for ${saveId}`);
  }
  try {
    ctx?.reportActivity?.({ phase: "processing" });
    const transcript = cuesToTranscript(
      parseCaptions(captions.text),
      request.range,
    );
    if (!transcript) {
      throw new TerminalError(
        `fetch-video-ytdlp: empty captions for ${saveId}`,
      );
    }
    const files = save.files ?? [];
    const newFiles: Array<WriteFileArgs> = [
      {
        kind: "text_file",
        filename: "transcript.txt",
        bytes: Buffer.from(`${transcript}\n`, "utf8"),
        mimeType: "text/plain",
      },
      subtitleFile(captions, request),
    ];
    if (captions.posterPath && !files.some((file) => file.kind === "poster")) {
      const bytes = await readPath(captions.posterPath);
      if (bytes) {
        const poster: WriteFileArgs = {
          kind: "poster",
          filename: posterFilename(0, extname(captions.posterPath) || ".jpg"),
          bytes,
          mimeType: captions.posterMimeType ?? "image/jpeg",
        };
        if (captions.infoJson?.thumbnail) {
          poster.sourceUrl = captions.infoJson.thumbnail;
        }
        Object.assign(poster, await probeImageDims(bytes));
        newFiles.push(poster);
      }
    }
    const patch: Partial<NewSave> = {
      transcript,
      transcriptModel: CAPTIONS_TRANSCRIPT_MODEL,
    };
    const hasMedia = files.some(
      (file) => isVideoFile(file) || file.kind === "audio",
    );
    if (!hasMedia) patch.mediaType = "text";
    applyYtdlpInfo(save, captions.infoJson, patch);
    ctx?.reportActivity?.({ phase: "saving" });
    patch.fileSize = fileSizeAfterMediaWrite(save.files, newFiles, [
      "text_file",
      "subtitle",
    ]);
    await runtime.persistSave(saveId, patch, {
      actorReason: "pipeline:fetch-video-ytdlp",
      replaceFilesWithKind: ["text_file", "subtitle"],
      newFiles,
    });
  } finally {
    await captions.cleanup();
  }
}

function applyYtdlpInfo(
  save: VideoDownloadSave,
  info: RawYtdlp | null,
  patch: Partial<NewSave>,
): void {
  if (!info) return;
  const rawJson = mergeYtdlpInfo(save.rawJson, info);
  patch.rawJson = rawJson;
  if (!save.author) {
    const author = saveAuthorFrom(rawJson.capture);
    if (author) patch.author = author;
  }
}

function clipFilename(
  request: DownloadRequest,
  index: number,
  ext: string,
  stem: "clip" | "audio",
): string {
  const suffix = index > 0 ? `-${index + 1}` : "";
  const range = request.range
    ? `-${Math.floor(request.range.start)}-${Math.ceil(request.range.end)}`
    : "";
  return `${stem}${range}${suffix}${ext}`;
}

const SUBTITLE_MIME_TYPES = {
  srt: "application/x-subrip",
  vtt: "text/vtt",
} as const;

/** Text keeps the site's caption file; SRT and VTT are rebuilt so a trim shifts their timings. */
function subtitleFile(
  captions: { text: string; subtitle: { filename: string; mimeType: string } },
  request: DownloadRequest,
): WriteFileArgs {
  const format = request.transcriptFormat;
  if (format === "txt") {
    return {
      kind: "subtitle",
      filename: captions.subtitle.filename,
      bytes: Buffer.from(captions.text, "utf8"),
      mimeType: captions.subtitle.mimeType,
    };
  }
  return {
    kind: "subtitle",
    filename: `transcript.${format}`,
    bytes: Buffer.from(
      cuesToSubtitles(parseCaptions(captions.text), format, request.range),
      "utf8",
    ),
    mimeType: SUBTITLE_MIME_TYPES[format],
  };
}

interface ItemPlan {
  kind: "video" | "audio" | "image";
  filename: string;
  /** `auto` follows the per-source poster policy; `platform` keeps only the site's thumbnail. */
  poster: "auto" | "platform" | "none";
}

async function filesForItem(
  item: DownloadedVideoItem,
  index: number,
  source: Source | null,
  plan: ItemPlan = {
    kind: "video",
    filename: videoFilename(index, extname(item.path).toLowerCase() || ".mp4"),
    poster: "auto",
  },
  platformSourceUrl: string | null = null,
): Promise<Array<WriteFileArgs> | null> {
  /** Videos and audio go to the Library by path: a long download must never be held in memory whole. */
  const [mediaSize, platformPosterBuf, ...subtitleSizes] = await Promise.all([
    fileSize(item.path),
    item.posterPath && plan.poster !== "none"
      ? readPath(item.posterPath)
      : Promise.resolve(null),
    ...item.subtitles.map((sub) => fileSize(sub.path)),
  ]);
  if (!mediaSize) return null;

  const dims =
    plan.kind === "video"
      ? (dimsFromYtdlpInfo(item.infoJson) ?? (await probeVideoDims(item.path)))
      : plan.kind === "image"
        ? await probeImageDims(await readFile(item.path))
        : null;
  const out: Array<WriteFileArgs> = [
    {
      kind: plan.kind,
      filename: plan.filename,
      sourcePath: item.path,
      size: mediaSize,
      mimeType: item.mimeType,
      ...dims,
    },
  ];

  if (plan.poster === "auto") {
    const poster = await resolvePoster({
      source,
      index,
      videoPath: item.path,
      platformPath: item.posterPath,
      platformBytes: platformPosterBuf,
      platformMimeType: item.posterMimeType,
      platformSourceUrl,
    });
    if (poster) out.push(poster);
  } else if (
    plan.poster === "platform" &&
    platformPosterBuf &&
    item.posterPath
  ) {
    const poster: WriteFileArgs = {
      kind: "poster",
      filename: posterFilename(index, extname(item.posterPath) || ".jpg"),
      bytes: platformPosterBuf,
      mimeType: item.posterMimeType ?? "image/jpeg",
    };
    if (platformSourceUrl) poster.sourceUrl = platformSourceUrl;
    Object.assign(poster, await probeImageDims(platformPosterBuf));
    out.push(poster);
  }

  for (let i = 0; i < item.subtitles.length; i++) {
    const sub = item.subtitles[i];
    const size = subtitleSizes[i];
    if (!sub || !size) continue;
    out.push({
      kind: "subtitle",
      filename: sub.filename,
      sourcePath: sub.path,
      size,
      mimeType: sub.mimeType,
    });
  }

  return out;
}

async function resolvePoster(args: {
  source: Source | null;
  index: number;
  videoPath: string;
  platformPath: string | null;
  platformBytes: Buffer | null;
  platformMimeType: string | null;
  platformSourceUrl: string | null;
}): Promise<PosterWrite | null> {
  if (
    usesPlatformPoster(args.source) &&
    args.platformBytes &&
    args.platformPath
  ) {
    const ext = extname(args.platformPath).toLowerCase() || ".jpg";
    const dims = await probeImageDims(args.platformBytes);
    const poster: PosterWrite = {
      kind: "poster",
      filename: posterFilename(args.index, ext),
      bytes: args.platformBytes,
      mimeType: args.platformMimeType ?? "image/jpeg",
    };
    if (args.platformSourceUrl) poster.sourceUrl = args.platformSourceUrl;
    Object.assign(poster, dims);
    return poster;
  }
  return buildFirstFramePoster(
    args.videoPath,
    posterFilename(args.index, ".jpg"),
  );
}

function readCaptureMedia(rawJson: RawJson | null): Array<CaptureMedia> | null {
  const media = rawJson?.capture?.media;
  return Array.isArray(media) ? media : null;
}

const CAPTURELESS = storedAsRawJson({ capture: {} });

function mergeYtdlpInfo(
  rawJson: RawJson | null | undefined,
  info: RawYtdlp,
): RawJson {
  const base = rawJson ?? CAPTURELESS;
  const capture = withYtdlpAuthor(base.capture ?? CAPTURELESS.capture, info);
  return { ...base, capture, ytdlp: info };
}

function dimsFromYtdlpInfo(
  info: RawYtdlp | null | undefined,
): { width: number; height: number } | null {
  if (!info) return null;
  const width = Number(info.width);
  const height = Number(info.height);
  if (
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    width > 0 &&
    height > 0
  ) {
    return { width, height };
  }
  return null;
}

/** Null when the file is missing or empty, which persisting would skip anyway. */
async function fileSize(p: string): Promise<number | null> {
  try {
    const { size } = await stat(p);
    return size > 0 ? size : null;
  } catch {
    return null;
  }
}

async function readPath(p: string): Promise<Buffer | null> {
  try {
    return await readFile(p);
  } catch {
    return null;
  }
}
