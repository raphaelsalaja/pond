import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Source } from "@pond/schema/db";
import type { RawYtdlp } from "@pond/schema/raw";
import type { ReportDownloadActivity } from "@shared/download-activity";
import type { DownloadRequest } from "@shared/downloader-contracts";
import { usesPlatformPoster } from "@shared/poster-policy";
import log from "electron-log/main.js";
import { z } from "zod";
import { TASK_WATCHDOG_MS } from "../pipeline/task-timeouts";
import { getVideoDownloadPrefs } from "../prefs";
import { partitionForIngest } from "../sync/accounts";
import { binariesAvailable } from "./binaries";
import { writeNetscapeCookies } from "./cookies";
import {
  cookieAttempts,
  downloadArgv,
  formatSelectionArgs,
} from "./yt-dlp-format";
import {
  isUnsupportedUrl,
  keepsPartialDownload,
  pickProducedFiles,
  pickProducedPoster,
  pickSubtitleFiles,
  readCompletedFiles,
} from "./yt-dlp-output";
import type { SubtitleFile } from "./yt-dlp-output";
import { runWithTimeout } from "./yt-dlp-process";
import { createYtdlpProgressReporter } from "./yt-dlp-progress";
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
const EXTRACT_TIMEOUT_MS = 45_000;
const EXTRACT_WATCHDOG_MS = 2 * 60_000;
const MAX_PLAYLIST_TIMEOUT_FACTOR = 4;
/** Cutting at exact frames re-encodes the section silently, so progress lines stall for longer. */
const SECTION_TIMEOUT_FACTOR = 4;
const VIDEO_WATCHDOG_MS = TASK_WATCHDOG_MS.fetch_video_ytdlp;

const ExtractedEntrySchema = z.looseObject({
  filesize: z.number().finite().nullable().optional().catch(null),
  filesize_approx: z.number().finite().nullable().optional().catch(null),
});

interface ExtractedEntry {
  path: string;
  filesize: number | null;
  filesizeApprox: number | null;
}

/** Format selection rewrites these on the video info: exact for one file, the formats' sum as approximate for a merge. */
async function readExtractedEntries(
  extractDir: string,
): Promise<Array<ExtractedEntry>> {
  let names: Array<string>;
  try {
    names = await readdir(extractDir);
  } catch {
    return [];
  }
  const entries: Array<ExtractedEntry> = [];
  for (const name of names) {
    if (!name.endsWith(".info.json")) continue;
    const path = join(extractDir, name);
    try {
      const parsed = ExtractedEntrySchema.safeParse(
        JSON.parse(await readFile(path, "utf8")),
      );
      if (!parsed.success) continue;
      entries.push({
        path,
        filesize: parsed.data.filesize ?? null,
        filesizeApprox: parsed.data.filesize_approx ?? null,
      });
    } catch {
      /** An unreadable entry just doesn't size the download. */
    }
  }
  return entries;
}

/** The cap only answers early when a size is known; an unknown one downloads and is enforced on disk. */
function overCap(entry: ExtractedEntry, capBytes: number): boolean {
  const size = entry.filesize ?? entry.filesizeApprox;
  return size !== null && size > capBytes;
}

export async function downloadVideo(
  args: DownloadVideoArgs,
): Promise<DownloadVideoResult> {
  await ensureYtDlp();
  const { ytdlp, ffmpeg } = binariesAvailable();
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
    const stored = await getVideoDownloadPrefs(args.source);
    /** A dialog download carries its own settings, so the source's size limit never applies to it. */
    const prefs =
      args.anySize || args.request
        ? { ...stored, maxFileSizeMb: null }
        : stored;
    const capBytes = prefs.maxFileSizeMb
      ? prefs.maxFileSizeMb * 1024 * 1024
      : null;
    const partition = args.source
      ? await partitionForIngest(args.source, args.accountId)
      : undefined;
    cookies = await writeNetscapeCookies(partition);

    const argvInput = {
      source: args.source,
      prefs,
      ffmpeg,
      allowPlaylist: Boolean(args.allowPlaylist),
      request: args.request,
    };
    const argv = downloadArgv(argvInput);

    const timeoutMs =
      HARD_TIMEOUT_MS *
      (args.request?.range ? SECTION_TIMEOUT_FACTOR : 1) *
      Math.min(
        MAX_PLAYLIST_TIMEOUT_FACTOR,
        Math.max(1, args.expectedCount ?? 1),
      );
    const extractTimeoutMs =
      EXTRACT_TIMEOUT_MS *
      Math.min(
        MAX_PLAYLIST_TIMEOUT_FACTOR,
        Math.max(1, args.expectedCount ?? 1),
      );
    let outcome: {
      mediaDir: string;
      completed: ReadonlySet<string> | undefined;
    } | null = null;
    /** Cookies can't add an extractor, so every attempt saying so settles it. */
    let unsupported = true;
    let oversized = false;
    for (const withCookies of cookieAttempts(args.source, cookies.count)) {
      if (attemptDir) await rm(attemptDir, { recursive: true, force: true });
      attemptDir = await mkdtemp(join(tmpdir(), "pond-ytdlp-out-"));
      const extractDir = join(attemptDir, "extract");
      const cookieArgs = withCookies ? ["--cookies", cookies.path] : [];

      args.reportActivity?.({ phase: "harvesting" });
      const extraction = await runWithTimeout(
        ytdlp,
        [
          argvInput.allowPlaylist ? "--yes-playlist" : "--no-playlist",
          "--skip-download",
          "--write-info-json",
          "--no-warnings",
          "--socket-timeout",
          "30",
          "--retries",
          "3",
          ...formatSelectionArgs(argvInput),
          ...cookieArgs,
          "-o",
          join(extractDir, "%(id)s.%(ext)s"),
          args.url,
        ],
        extractTimeoutMs,
        args.signal,
        undefined,
        EXTRACT_WATCHDOG_MS,
      );
      if (!isUnsupportedUrl(extraction.stderr)) unsupported = false;
      const entries = await readExtractedEntries(extractDir);
      if (entries.length === 0) {
        log.warn(
          "[pond yt-dlp] extraction produced no info",
          args.url,
          extraction.stderr.slice(-400),
        );
        if (args.signal?.aborted) break;
        continue;
      }

      if (
        capBytes !== null &&
        entries.every((entry) => overCap(entry, capBytes))
      ) {
        log.info("[pond yt-dlp] every video over the size limit, skipping", {
          url: args.url,
          entries: entries.length,
        });
        oversized = true;
        break;
      }

      const mediaDir = join(attemptDir, "media");
      const manifest = join(attemptDir, "completed.txt");
      const attemptArgv = [
        ...argv,
        ...cookieArgs,
        "--print-to-file",
        "after_move:%(filepath)s",
        manifest,
        "-o",
        join(mediaDir, "%(id)s.%(ext)s"),
      ];
      /** A single video reuses its extraction; playlists re-extract since one info file can't feed them all. */
      if (entries.length === 1 && entries[0]) {
        attemptArgv.push("--load-info-json", entries[0].path);
      } else {
        attemptArgv.push(args.url);
      }
      log.info(
        "[pond yt-dlp] downloading",
        args.url,
        `(cookies=${withCookies ? cookies.count : 0})`,
      );
      const { code, stderr } = await runWithTimeout(
        ytdlp,
        attemptArgv,
        timeoutMs,
        args.signal,
        args.reportActivity
          ? createYtdlpProgressReporter(args.reportActivity)
          : undefined,
        VIDEO_WATCHDOG_MS,
      );
      const completed = await readCompletedFiles(manifest);
      if (code === 0) {
        /** after_move names the merged file, so leftover streams in the directory are ignored. */
        outcome = {
          mediaDir,
          completed: completed.size > 0 ? completed : undefined,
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
      if (keepsPartialDownload(code, completed.size, args.expectedCount ?? 1)) {
        log.info(
          "[pond yt-dlp] keeping finished files despite a failed entry",
          args.url,
          `(${completed.size})`,
        );
        outcome = { mediaDir, completed };
        break;
      }
      if (args.signal?.aborted) break;
    }
    if (oversized && prefs.maxFileSizeMb) {
      await cleanup();
      return {
        ok: false,
        reason: "oversized",
        limitMb: prefs.maxFileSizeMb,
      };
    }
    if (!outcome) {
      await cleanup();
      return unsupported && !args.signal?.aborted
        ? { ok: false, reason: "unsupported" }
        : FAILED;
    }
    const { mediaDir } = outcome;

    args.reportActivity?.({ phase: "processing" });
    const produced = await pickProducedFiles(mediaDir, outcome.completed);
    /** Sizes the extraction couldn't know get enforced on disk, so the cap is a boundary either way. */
    const withinCap =
      capBytes === null
        ? produced
        : produced.filter((file) => file.size <= capBytes);
    if (withinCap.length < produced.length) {
      log.info("[pond yt-dlp] dropped files over the size limit", {
        url: args.url,
        dropped: produced.length - withinCap.length,
      });
    }
    if (produced.length === 0 || withinCap.length === 0) {
      log.warn("[pond yt-dlp] no output file produced", args.url);
      await cleanup();
      if (withinCap.length === 0 && produced.length > 0 && capBytes !== null) {
        return {
          ok: false,
          reason: "oversized",
          limitMb: prefs.maxFileSizeMb ?? 0,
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
    for (let i = 0; i < withinCap.length; i++) {
      const file = withinCap[i];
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
