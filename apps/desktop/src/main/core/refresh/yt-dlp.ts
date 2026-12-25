import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import type { RawYtdlp } from "@pond/schema/raw";
import type { ReportDownloadActivity } from "@shared/download-activity";
import type { DownloadRequest } from "@shared/downloader-contracts";
import { usesPlatformPoster } from "@shared/poster-policy";
import log from "electron-log/main.js";
import { VIDEO_DOWNLOAD_MAX_MS } from "../pipeline/task-timeouts";
import { getVideoDownloadPrefs } from "../prefs";
import { partitionForIngest } from "../sync/accounts";
import { binariesAvailable } from "./binaries";
import { writeNetscapeCookies } from "./cookies";
import {
  cookieAttempts,
  downloadArgv,
  maxFileSizeBytes,
} from "./yt-dlp-format";
import {
  countSizeFilterSkips,
  isUnsupportedUrl,
  keepsPartialDownload,
  pickProducedFiles,
  pickProducedPoster,
  pickSubtitleFiles,
  readCompletedFiles,
  skippedForSize,
} from "./yt-dlp-output";
import type { SubtitleFile } from "./yt-dlp-output";
import { runWithTimeout } from "./yt-dlp-process";
import {
  createYtdlpProgressReporter,
  createYtdlpStallLimit,
} from "./yt-dlp-progress";
import { ensureYtDlp } from "./yt-dlp-updater";

interface DownloadVideoArgs {
  url: string;
  source: Source | null;
  accountId?: string | null;
  signal?: AbortSignal;
  reportActivity?: ReportDownloadActivity;
  /** Quoted/carousel tweets are a yt-dlp playlist; YouTube watch URLs must never expand. */
  allowPlaylist?: boolean;
  expectedCount?: number;
  /** A download someone set up in the Download dialog; overrides the per-source preferences. */
  request?: DownloadRequest;
  /** Someone asked for this video, so the Source's size limit doesn't apply. */
  anySize?: boolean;
}

export interface DownloadedVideoItem {
  path: string;
  mimeType: string;
  size: number;
  infoJson: RawYtdlp | null;
  posterPath: string | null;
  posterMimeType: string | null;
  subtitles: Array<SubtitleFile>;
}

export interface DownloadedVideos {
  ok: true;
  items: Array<DownloadedVideoItem>;
  cleanup: () => Promise<void>;
}

/** `unsupported` means yt-dlp can't read this link at all, `oversized` that the size limit skipped it; `failed` covers everything a retry might fix. */
export type DownloadVideoResult =
  | DownloadedVideos
  | { ok: false; reason: "unsupported" | "failed" }
  | { ok: false; reason: "oversized"; limitMb: number };

const FAILED = { ok: false, reason: "failed" } as const;

const HARD_TIMEOUT_MS = 90_000;
const MAX_PLAYLIST_TIMEOUT_FACTOR = 4;
/** Cutting at exact frames re-encodes the section silently, so progress lines stall for longer. */
const SECTION_TIMEOUT_FACTOR = 4;
/** Merging or converting a long video can take minutes, all of them silent. */
const STEP_STALL_MS = 10 * 60_000;

interface DownloadVideoRuntime {
  ensureYtDlp: typeof ensureYtDlp;
  binariesAvailable: () => Pick<
    ReturnType<typeof binariesAvailable>,
    "ytdlp" | "ffmpeg"
  >;
  getVideoDownloadPrefs: typeof getVideoDownloadPrefs;
  partitionForIngest: typeof partitionForIngest;
  writeNetscapeCookies: typeof writeNetscapeCookies;
  runYtDlp: typeof runWithTimeout;
}

const defaultRuntime: DownloadVideoRuntime = {
  ensureYtDlp,
  binariesAvailable,
  getVideoDownloadPrefs,
  partitionForIngest,
  writeNetscapeCookies,
  runYtDlp: runWithTimeout,
};

export async function downloadVideo(
  args: DownloadVideoArgs,
  runtime: DownloadVideoRuntime = defaultRuntime,
): Promise<DownloadVideoResult> {
  await runtime.ensureYtDlp();
  const { ytdlp, ffmpeg } = runtime.binariesAvailable();
  if (!ytdlp) {
    log.debug("[pond yt-dlp] binary unavailable, skipping", args.url);
    return FAILED;
  }
  if (args.signal?.aborted) {
    log.info("[pond yt-dlp] aborted before start", args.url);
    return FAILED;
  }

  let cookies: Awaited<ReturnType<typeof writeNetscapeCookies>> | null = null;
  let attemptDir: string | null = null;
  let cleanupCalled = false;
  const cleanup = async () => {
    if (cleanupCalled) return;
    cleanupCalled = true;
    if (cookies) await cookies.cleanup();
    if (attemptDir) {
      try {
        await rm(attemptDir, { recursive: true, force: true });
      } catch (error) {
        log.warn("[pond yt-dlp] tmpdir cleanup failed", attemptDir, error);
      }
    }
  };

  try {
    const stored = await runtime.getVideoDownloadPrefs(args.source);
    /** A dialog download carries its own settings, so the Source's size limit never applies to it. */
    const prefs =
      args.anySize || args.request
        ? { ...stored, maxFileSizeMb: null }
        : stored;
    const maxBytes = maxFileSizeBytes(prefs);
    const partition = args.source
      ? await runtime.partitionForIngest(args.source, args.accountId)
      : undefined;
    cookies = await runtime.writeNetscapeCookies(partition);

    const argv = downloadArgv({
      source: args.source,
      prefs,
      ffmpeg,
      allowPlaylist: Boolean(args.allowPlaylist),
      request: args.request,
    });

    const timeoutMs =
      HARD_TIMEOUT_MS *
      (args.request?.range ? SECTION_TIMEOUT_FACTOR : 1) *
      Math.min(
        MAX_PLAYLIST_TIMEOUT_FACTOR,
        Math.max(1, args.expectedCount ?? 1),
      );
    let outcome: {
      mediaDir: string;
      completed: ReadonlySet<string> | undefined;
      oversized: boolean;
    } | null = null;
    /** Cookies can't add an extractor, so every attempt saying so settles it. */
    let unsupported = true;
    /** Every attempt starts from nothing, so they share one limit. */
    const stopAt = Date.now() + VIDEO_DOWNLOAD_MAX_MS;
    for (const withCookies of cookieAttempts(args.source, cookies.count)) {
      if (attemptDir) await rm(attemptDir, { recursive: true, force: true });
      attemptDir = await mkdtemp(join(tmpdir(), "pond-ytdlp-out-"));
      const mediaDir = join(attemptDir, "media");
      const manifest = join(attemptDir, "completed.txt");
      const attemptArgv = [
        ...argv,
        ...(withCookies ? ["--cookies", cookies.path] : []),
        "--print-to-file",
        "after_move:%(filepath)s",
        manifest,
        "-o",
        join(mediaDir, "%(id)s.%(ext)s"),
        args.url,
      ];
      log.info(
        "[pond yt-dlp] downloading",
        args.url,
        `(cookies=${withCookies ? cookies.count : 0})`,
      );
      args.reportActivity?.({ phase: "harvesting" });
      const { code, stdout, stderr } = await runtime.runYtDlp(
        ytdlp,
        attemptArgv,
        timeoutMs,
        args.signal,
        args.reportActivity
          ? createYtdlpProgressReporter(args.reportActivity)
          : undefined,
        stopAt - Date.now(),
        createYtdlpStallLimit(timeoutMs, STEP_STALL_MS),
      );
      const completed = await readCompletedFiles(manifest);
      if (code === 0) {
        /** after_move names the merged file, so leftover streams in the directory are ignored. */
        outcome = {
          mediaDir,
          completed: completed.size > 0 ? completed : undefined,
          oversized: skippedForSize(stdout),
        };
        break;
      }
      log.warn(
        "[pond yt-dlp] non-zero exit",
        code,
        args.url,
        stderr.slice(-400),
      );
      if (!isUnsupportedUrl(stderr)) unsupported = false;
      const settled = completed.size + countSizeFilterSkips(stdout);
      if (keepsPartialDownload(code, settled, args.expectedCount ?? 1)) {
        log.info(
          "[pond yt-dlp] keeping finished files despite a failed entry",
          args.url,
          `(${completed.size})`,
        );
        outcome = { mediaDir, completed, oversized: skippedForSize(stdout) };
        break;
      }
      if (args.signal?.aborted || Date.now() >= stopAt) break;
    }
    if (!outcome) {
      await cleanup();
      return unsupported && !args.signal?.aborted
        ? { ok: false, reason: "unsupported" }
        : FAILED;
    }
    const { mediaDir } = outcome;

    args.reportActivity?.({ phase: "processing" });
    const downloaded = await pickProducedFiles(mediaDir, outcome.completed);
    /** Streamed video can hide its size until it's on disk. */
    const produced =
      maxBytes === null
        ? downloaded
        : downloaded.filter((file) => file.size <= maxBytes);
    const oversized = outcome.oversized || produced.length < downloaded.length;
    if (produced.length === 0) {
      log.warn("[pond yt-dlp] no output file to keep", args.url, { oversized });
      await cleanup();
      if (oversized && prefs.maxFileSizeMb) {
        return {
          ok: false,
          reason: "oversized",
          limitMb: prefs.maxFileSizeMb,
        };
      }
      return FAILED;
    }

    const wantPoster =
      Boolean(args.request) ||
      usesPlatformPoster(args.source) ||
      Boolean(prefs.embedThumbnail);
    const subtitles =
      prefs.subtitles === "download" && args.request?.mode !== "audio"
        ? await pickSubtitleFiles(mediaDir)
        : [];
    const items: Array<DownloadedVideoItem> = [];
    for (let i = 0; i < produced.length; i++) {
      const file = produced[i];
      if (!file) continue;
      const poster = wantPoster
        ? await pickProducedPoster(mediaDir, file.path)
        : null;
      items.push({
        path: file.path,
        mimeType: file.mimeType,
        size: file.size,
        infoJson: file.infoJson,
        posterPath: poster?.path ?? null,
        posterMimeType: poster?.mimeType ?? null,
        subtitles: i === 0 ? subtitles : [],
      });
      log.info("[pond yt-dlp] wrote", file.path, `(${file.size} bytes)`);
    }
    if (items.length === 0) {
      await cleanup();
      return FAILED;
    }
    return { ok: true, items, cleanup };
  } catch (error) {
    log.warn("[pond yt-dlp] unexpected error", args.url, error);
    await cleanup();
    return FAILED;
  }
}
