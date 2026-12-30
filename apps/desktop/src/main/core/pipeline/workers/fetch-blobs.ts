import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { tasks } from "@pond/schema/db";
import type { Save, SaveFile, Source } from "@pond/schema/db";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { RawJson } from "@pond/schema/raw";
import { classifyLibraryFile, storageKindForFormat } from "@shared/file-format";
import {
  IMAGE_KIND,
  inferKindFromFilename,
  isOriginalImageKind,
  VIDEO_KIND,
} from "@shared/save-file-names";
import { isAvatarUrl } from "@shared/tweet-card";
import { and, eq, sql } from "drizzle-orm";
import { session } from "electron";
import log from "electron-log/main.js";
import pLimit from "p-limit";
import { getDb } from "../../../db";
import { fetchMediaBatch } from "../../../lib/blob";
import type { StagedMediaFile } from "../../../lib/blob";
import { bufferView } from "../../../lib/byte-view";
import type {
  MediaFetcher,
  TransferOptions,
} from "../../../lib/download-transfer";
import { probeImageDims, processImage } from "../../../lib/image-process";
import { persistSave } from "../../persist-save";
import { getImageDownloadPrefs, getVideoDownloadPrefs } from "../../prefs";
import { browserUserAgent } from "../../refresh/harvest-window/constants";
import { isGithubGeneratedOpenGraph } from "../../refresh/harvest/github/open-graph";
import {
  ensureSaveThumbnail,
  repairMismatchedThumbnail,
} from "../../save-thumbnail";
import { partitionForIngest } from "../../sync/accounts";
import { TerminalError, TransientError } from "../extractors/errors";
import { isFreshHarvest, isSyncSeed } from "../harvest-freshness";
import { hasDirectVideoExtension, planOps } from "../specs";
import {
  QueueWorkerImageDimsSchema,
  QueueWorkerImageResultSchema,
} from "../worker-contract";
import { runQueueWorkerJob } from "../worker-host";
import { readSave } from "./apply";
import type { WriteFileArgs } from "./apply";
import { fileSizeAfterMediaWrite } from "./media-file-size";
import { fetchSourceIcon } from "./source-icon";

interface FetchBlobsContext extends TransferOptions {
  leaseToken?: string;
  cancellationFence?: number;
  attempt?: number;
  maxAttempts?: number;
}

export async function runFetchBlobs(
  saveId: string,
  ctx: FetchBlobsContext = {},
): Promise<void> {
  const save = await readSave(saveId);
  if (!save) return;

  const icon =
    save.source === "web"
      ? fetchSourceIcon(saveId, save).catch((cause: unknown) => {
          log.warn(
            "[pond pipeline:fetch-blobs] source icon failed",
            saveId,
            cause,
          );
        })
      : undefined;
  const stagingDir = await mkdtemp(join(tmpdir(), "pond-fetch-blobs-"));
  try {
    await fetchMissingMedia(saveId, save, { ...ctx, stagingDir });
  } finally {
    await rm(stagingDir, { recursive: true, force: true }).catch(
      (cause: unknown) => {
        log.warn("[pond pipeline:fetch-blobs] staging cleanup failed", cause);
      },
    );
    await icon;
  }
}

/**
 * Downloads stream to disk, so only image processing holds a file's bytes. Every
 * fetch_blobs task shares this limit, so memory stays at a few images however many
 * Saves are downloading at once or however many files a post holds.
 */
const IMAGE_PROCESSING_CONCURRENCY = 2;
const imageProcessing = pLimit(IMAGE_PROCESSING_CONCURRENCY);

async function fetchMissingMedia(
  saveId: string,
  save: Save,
  ctx: FetchBlobsContext & { stagingDir: string },
): Promise<void> {
  const { autoDownload } = await getVideoDownloadPrefs(save.source);
  const media = collectMediaRequests(save.rawJson, {
    includeVideo: autoDownload,
  });
  const urls = media.map((entry) => entry.url);
  const directFileUrls = new Set(
    media.flatMap((entry) => (entry.directFile ? [entry.url] : [])),
  );
  if (urls.length === 0) {
    log.debug("[pond pipeline:fetch-blobs] no media urls, skipping", saveId);
    return;
  }

  const existingFiles = save.files ?? [];
  const missing = missingMediaUrls(urls, existingFiles);
  if (missing.length === 0) {
    log.debug(
      "[pond pipeline:fetch-blobs] all media already on disk, checking thumbnail",
      saveId,
    );
    await recordExhaustedMedia(saveId, []);
    await repairMismatchedThumbnail(saveId, save);
    return;
  }

  const imagePrefs = await getImageDownloadPrefs(save.source);
  const imageMaxBytes = imagePrefs.maxFileSizeMb
    ? imagePrefs.maxFileSizeMb * 1024 * 1024
    : null;

  const missingSet = new Set(missing);
  const results = retryWebPageMisses(
    await fetchMediaBatch(
      media.filter((entry) => missingSet.has(entry.url)),
      {
        imageMaxBytes,
        challengeFetcher: harvestSessionFetcher(save),
        ...ctx,
      },
    ),
    ctx.attempt,
  );
  /* A video link can expire before the post's images do, and yt-dlp would then open the post with nothing pacing it. */
  if (seedLinksExpired(results, save.rawJson)) await rereadExpiredSeed(save);
  const deferredVideos = deferredVideoUrls(results, save);
  let settlement: MediaFetchSettlement;
  try {
    settlement = settleMediaFetches(results, {
      optionalGeneratedCard: save.source === "github",
      othersStored: missing.length < urls.length,
      videoDeferred: deferredVideos.size > 0,
      finalAttempt:
        ctx.attempt !== undefined &&
        ctx.maxAttempts !== undefined &&
        ctx.attempt >= ctx.maxAttempts,
    });
  } catch (error) {
    if (error instanceof TerminalError) {
      await rereadExpiredSeed(save);
      await recordExhaustedMedia(saveId, exhaustedMediaUrls(results));
    }
    throw error;
  }
  if (settlement.generatedCardMissed) {
    ctx.signal?.throwIfAborted();
    await recordExhaustedMedia(saveId, unfetchedMediaUrls(results));
    try {
      const { runRenderTextCover } = await import("./render-text-cover");
      await runRenderTextCover(saveId, { imageFallback: true });
    } catch (error) {
      log.warn(
        "[pond pipeline:fetch-blobs] text cover fallback failed",
        saveId,
        error,
      );
    }
    log.debug(
      "[pond pipeline:fetch-blobs] generated preview unavailable",
      saveId,
    );
    return;
  }
  const { fetched, transientMisses } = settlement;
  if (fetched.length === 0 && transientMisses > 0) {
    throw new TransientError(
      `fetch-blobs: ${transientMisses}/${missing.length} media still pending`,
    );
  }
  const exhausted = exhaustedMediaUrls(results).filter(
    (url) =>
      !deferredVideos.has(url) &&
      (save.source !== "github" || !isGithubGeneratedOpenGraph(url)),
  );
  if (fetched.length === 0) {
    if (deferredVideos.size > 0) {
      log.info("[pond pipeline:fetch-blobs] left oversized videos to yt-dlp", {
        saveId,
        count: deferredVideos.size,
      });
    }
    await recordExhaustedMedia(saveId, exhausted);
    return;
  }

  ctx.signal?.throwIfAborted();
  ctx.reportActivity?.({ phase: "processing" });
  const newFiles = await Promise.all(
    fetched.map((entry) => {
      const kind = fetchedFileKind(entry.file, directFileUrls.has(entry.url));
      if (kind !== IMAGE_KIND) {
        return Promise.resolve(stagedWrite(entry.file, kind, entry.url));
      }
      return imageProcessing(async () => {
        ctx.signal?.throwIfAborted();
        return prepareImage(entry.file, entry.url, imagePrefs, ctx);
      });
    }),
  );

  /* When every media URL changed (a page's new cover, or signed CDN URLs that differ on each read), the old media would otherwise stay first and the save would gain duplicates. Replace only when every new download worked. */
  const replaceKinds = [...new Set(newFiles.map((f) => f.kind))];
  const allChanged =
    missing.length === urls.length &&
    existingFiles.some((f) => replaceKinds.includes(f.kind));
  /* Writing a partial set would leave old and new media side by side, and the retry would then see only some URLs as missing and never replace. */
  if (allChanged && transientMisses > 0) {
    throw new TransientError(
      `fetch-blobs: ${transientMisses}/${missing.length} media still pending`,
    );
  }
  const plan = allChanged
    ? changedMediaPlan(existingFiles, replaceKinds, {
        requested: urls.length,
        downloaded: newFiles.length,
        deferredVideos: deferredVideos.size,
      })
    : "add";
  const replaceStale = plan === "replace";
  if (plan === "keep") {
    await recordExhaustedMedia(saveId, exhausted);
    return;
  }
  /* Posters are matched to videos by position, so new videos need new posters. */
  if (replaceStale && replaceKinds.includes("video")) {
    replaceKinds.push("poster");
  }

  ctx.signal?.throwIfAborted();
  ctx.reportActivity?.({ phase: "saving" });
  await persistSave(
    saveId,
    {
      fileSize: fileSizeAfterMediaWrite(
        existingFiles,
        newFiles,
        replaceStale ? replaceKinds : [],
      ),
    },
    {
      actorReason: "pipeline:fetch-blobs",
      newFiles,
      replaceFilesWithKind: replaceStale ? replaceKinds : undefined,
    },
  );
  const saved = await readSave(saveId);
  if (replaceStale) await ensureSaveThumbnail(saveId, saved, { force: true });
  await repairMismatchedThumbnail(saveId, saved);
  log.info("[pond pipeline:fetch-blobs] wrote", {
    saveId,
    count: newFiles.length,
  });

  if (transientMisses > 0) {
    throw new TransientError(
      `fetch-blobs: ${transientMisses}/${missing.length} media still pending`,
    );
  }
  await recordExhaustedMedia(saveId, exhausted);
}

/** A lost file from a Seed this old more likely means an expired link than media the author removed. */
export function seedLinksExpired(
  results: ReadonlyArray<Pick<MediaBatchResults[number], "miss">>,
  rawJson: RawJson | null,
  now = Date.now(),
): boolean {
  return (
    isSyncSeed(rawJson) &&
    !isFreshHarvest(rawJson, now) &&
    results.some((result) => result.miss === "permanent")
  );
}

async function rereadExpiredSeed(save: Save): Promise<void> {
  if (!(await harvestExpiredSeed(save))) return;
  throw new TransientError(
    "fetch-blobs: media links expired; reading the post again",
  );
}

/**
 * A list walk's media links can expire while a long import waits, so a Save seeded from one reads its post
 * once before its media counts as gone. The new Capture is no longer a list Seed, so this can't repeat.
 */
export async function harvestExpiredSeed(
  save: Pick<Save, "id" | "rawJson">,
): Promise<boolean> {
  if (!isSyncSeed(save.rawJson)) return false;
  const db = await getDb();
  const now = new Date();
  const reopened = db
    .update(tasks)
    .set({
      status: "pending",
      payload: sql`json_set(COALESCE(${tasks.payload}, '{}'), '$.force', json('true'))`,
      nextRunAt: now,
      completedAt: null,
      updatedAt: now,
    })
    .where(
      and(
        eq(tasks.saveId, save.id),
        eq(tasks.op, "harvest_metadata"),
        eq(tasks.status, "done"),
      ),
    )
    .run();
  return reopened.changes === 1;
}

/**
 * What to do with downloads when every media URL changed, so none can be matched
 * to a stored file. Adding a partial set would duplicate images and replacing with
 * it could lose one. A deferred video is yt-dlp's, and so is any video it stored.
 */
export function changedMediaPlan(
  files: ReadonlyArray<SaveFile>,
  kinds: ReadonlyArray<SaveFile["kind"]>,
  counts: { requested: number; downloaded: number; deferredVideos: number },
): "replace" | "keep" | "add" {
  const complete =
    counts.downloaded === counts.requested - counts.deferredVideos;
  const sharesVideos = counts.deferredVideos > 0 && kinds.includes(VIDEO_KIND);
  if (complete && !sharesVideos) return "replace";
  return files.some((file) => kinds.includes(file.kind) && file.sourceUrl)
    ? "keep"
    : "add";
}

function stagedWrite(
  file: StagedMediaFile,
  kind: SaveFile["kind"],
  sourceUrl: string,
): WriteFileArgs {
  const write: WriteFileArgs = {
    kind,
    filename: file.filename,
    sourcePath: file.path,
    size: file.size,
    sha256: file.sha256,
    sourceUrl,
  };
  if (file.mimeType) write.mimeType = file.mimeType;
  return write;
}

/**
 * Reads one downloaded image, applies the download settings, and writes any re-encoded
 * result next to it, so the bytes are released as soon as this image is done.
 */
async function prepareImage(
  file: StagedMediaFile,
  sourceUrl: string,
  prefs: Awaited<ReturnType<typeof getImageDownloadPrefs>>,
  ctx: FetchBlobsContext,
): Promise<WriteFileArgs> {
  const lease =
    ctx.leaseToken && ctx.cancellationFence !== undefined
      ? { leaseToken: ctx.leaseToken, cancellationFence: ctx.cancellationFence }
      : null;
  const original = await readFile(file.path);
  const processed = lease
    ? QueueWorkerImageResultSchema.nullable().parse(
        await runQueueWorkerJob(
          {
            operation: "process_image",
            bytes: original,
            filename: file.filename,
            mimeType: file.mimeType,
            prefs,
            ...lease,
          },
          { signal: ctx.signal },
        ),
      )
    : await processImage(original, file.filename, file.mimeType, prefs);
  const stored = processed ? bufferView(processed.bytes) : original;
  const dims =
    processed?.width && processed.height
      ? { width: processed.width, height: processed.height }
      : lease
        ? QueueWorkerImageDimsSchema.nullable().parse(
            await runQueueWorkerJob(
              { operation: "probe_image", bytes: stored, ...lease },
              { signal: ctx.signal },
            ),
          )
        : await probeImageDims(stored);
  let write: WriteFileArgs;
  if (processed) {
    const path = `${file.path}-processed`;
    await writeFile(path, stored);
    write = {
      kind: IMAGE_KIND,
      filename: processed.filename,
      sourcePath: path,
      size: stored.byteLength,
      mimeType: processed.mimeType,
      sourceUrl,
    };
  } else {
    write = stagedWrite(file, IMAGE_KIND, sourceUrl);
  }
  if (dims) {
    write.width = dims.width;
    write.height = dims.height;
  }
  return write;
}

const WEB_PAGE_ATTEMPTS = 3;

/**
 * A media link that answers with a web page is a wrong link, or a block or sign-in page that no header marks.
 * The two look alike, so it gets a few tries instead of failing at once or using every attempt.
 * A run with no attempt number has no retry after it.
 */
export function retryWebPageMisses(
  results: MediaBatchResults,
  attempt = WEB_PAGE_ATTEMPTS,
): MediaBatchResults {
  if (attempt >= WEB_PAGE_ATTEMPTS) return results;
  return results.map((result) =>
    result.miss === "not_media" ? { ...result, miss: "transient" } : result,
  );
}

/** A retry re-fetches every missing url, so only a settled task can call a miss final. */
export function exhaustedMediaUrls(results: MediaBatchResults): Array<string> {
  return results
    .filter((result) => !result.file && result.miss !== "transient")
    .map((result) => result.url);
}

/** The generated-card fallback fires on the final attempt, so even a transient-looking miss is exhausted there. */
export function unfetchedMediaUrls(results: MediaBatchResults): Array<string> {
  return results.filter((result) => !result.file).map((result) => result.url);
}

/**
 * Once the task settles, missing files are indistinguishable from a medialess post unless the capture records that the download gave up.
 * An empty list clears the record, because every file is now stored.
 */
async function recordExhaustedMedia(
  saveId: string,
  urls: Array<string>,
): Promise<void> {
  try {
    const save = await readSave(saveId);
    if (!save?.rawJson?.capture) return;
    if (
      urls.length === 0 &&
      !save.rawJson.capture.extras?.mediaFetchExhausted
    ) {
      return;
    }
    const rawJson = structuredClone(save.rawJson);
    const extras = { ...rawJson.capture.extras };
    if (urls.length === 0) delete extras.mediaFetchExhausted;
    else extras.mediaFetchExhausted = { at: new Date().toISOString(), urls };
    rawJson.capture.extras = extras;
    await persistSave(
      saveId,
      { rawJson },
      { actorReason: "pipeline:fetch-blobs:media-exhausted" },
    );
  } catch (error) {
    log.warn(
      "[pond pipeline:fetch-blobs] could not record exhausted media",
      saveId,
      error,
    );
  }
}

/** The harvest window passes a site's bot challenge in this partition, so its cookies and user agent let the media request through. */
function harvestSessionFetcher(save: Save): MediaFetcher {
  return async (url, init) => {
    const partition = await partitionForIngest(save.source, save.accountId);
    const headers = new Headers(init.headers);
    headers.set("user-agent", browserUserAgent());
    return session.fromPartition(partition).fetch(url, { ...init, headers });
  };
}

type MediaBatchResults = Awaited<ReturnType<typeof fetchMediaBatch>>;

/**
 * Videos over the blob size cap that fetch_video_ytdlp and ensure_poster still get to
 * handle. Sources without a video step have nothing to fall back to, so theirs stay misses.
 */
export function deferredVideoUrls(
  results: MediaBatchResults,
  save: { source: Source; rawJson: RawJson | null },
): ReadonlySet<string> {
  if (!planOps(save.source).includes("fetch_video_ytdlp")) return new Set();
  const videos = new Set(
    walkCaptureMedia(save.rawJson?.capture)
      .filter((media) => media.type === "video")
      .map((media) => media.url),
  );
  return new Set(
    results
      .filter((result) => result.miss === "too_large" && videos.has(result.url))
      .map((result) => result.url),
  );
}

interface FetchedMediaSummary {
  fetched: Array<{
    url: string;
    file: NonNullable<MediaBatchResults[number]["file"]>;
  }>;
  transientMisses: number;
}

export function requireFetchedMedia(
  results: MediaBatchResults,
  requestedCount: number,
  opts: { videoDeferred?: boolean; othersStored?: boolean } = {},
): FetchedMediaSummary {
  const fetched = fetchedFiles(results);
  const transientMisses = results.filter(
    (result) => result.miss === "transient",
  ).length;
  if (fetched.length > 0) return { fetched, transientMisses };
  if (transientMisses > 0) {
    throw new TransientError(
      `fetch-blobs: ${transientMisses}/${requestedCount} media transiently unavailable`,
    );
  }
  if (opts.videoDeferred === true || opts.othersStored === true) {
    return { fetched, transientMisses };
  }
  const challenged = results.filter(
    (result) => result.miss === "challenged",
  ).length;
  if (challenged > 0) {
    throw new TerminalError(
      `fetch-blobs: ${challenged}/${requestedCount} media blocked by bot protection`,
    );
  }
  const tooLarge = results.filter(
    (result) => result.miss === "too_large",
  ).length;
  if (tooLarge > 0) {
    throw new TerminalError(
      `fetch-blobs: ${tooLarge}/${requestedCount} media over the download size limit`,
    );
  }
  const webPages = results.filter(
    (result) => result.miss === "not_media",
  ).length;
  if (webPages > 0) {
    throw new TerminalError(
      `fetch-blobs: ${webPages}/${requestedCount} media links returned a web page instead of a file`,
    );
  }
  throw new TerminalError(
    `fetch-blobs: ${requestedCount}/${requestedCount} media permanently unavailable`,
  );
}

interface MediaFetchSettlement extends FetchedMediaSummary {
  /** Every URL was GitHub's generated card, and none of them downloaded. */
  generatedCardMissed: boolean;
}

/**
 * A custom preview is required media. GitHub's generated card is retried
 * when opengraph.githubassets.com rate-limits, and the last miss renders
 * the text cover instead of failing the save.
 */
export function settleMediaFetches(
  results: MediaBatchResults,
  opts: {
    optionalGeneratedCard?: boolean;
    finalAttempt?: boolean;
    /** The post's other media are on disk, so a lost file leaves it partial instead of failed. */
    othersStored?: boolean;
    /** A later step still handles a video, so permanent misses here don't fail the Save. */
    videoDeferred?: boolean;
  } = {},
): MediaFetchSettlement {
  const optional = opts.optionalGeneratedCard === true;
  const required = results.filter(
    (result) => !optional || !isGithubGeneratedOpenGraph(result.url),
  );
  const generated = optional
    ? results.filter((result) => isGithubGeneratedOpenGraph(result.url))
    : [];
  const generatedFetched = fetchedFiles(generated);
  if (required.length === 0) {
    if (generated.length === 0) {
      const summary = requireFetchedMedia(results, results.length);
      return { ...summary, generatedCardMissed: false };
    }
    if (generatedFetched.length > 0) {
      return {
        fetched: generatedFetched,
        transientMisses: 0,
        generatedCardMissed: false,
      };
    }
    /* GitHub renders these cards on demand, so any miss is a generation or rate-limit window rather than evidence the card is gone for good. */
    const transientMisses = generated.filter((result) => !result.file).length;
    if (transientMisses > 0 && opts.finalAttempt !== true) {
      return { fetched: [], transientMisses, generatedCardMissed: false };
    }
    return { fetched: [], transientMisses: 0, generatedCardMissed: true };
  }
  const summary = requireFetchedMedia(required, required.length, opts);
  return {
    fetched: [...summary.fetched, ...generatedFetched],
    transientMisses: summary.transientMisses,
    generatedCardMissed: false,
  };
}

function fetchedFiles(
  results: MediaBatchResults,
): FetchedMediaSummary["fetched"] {
  return results.flatMap((result) =>
    result.file ? [{ url: result.url, file: result.file }] : [],
  );
}

interface CollectedMediaRequest {
  url: string;
  directFile?: boolean;
  filename?: string;
  mimeType?: string;
}

function collectMediaRequests(
  rawJson: RawJson | null,
  opts: { includeVideo: boolean },
): Array<CollectedMediaRequest> {
  const out: Array<CollectedMediaRequest> = [];
  const seen = new Set<string>();
  for (const media of walkCaptureMedia(rawJson?.capture)) {
    if (
      media.type === "video" &&
      (!opts.includeVideo || !hasDirectVideoExtension(media.url))
    ) {
      continue;
    }
    /* A harvest can store the author's avatar as tweet media; it is not part of the post, and a failed avatar fetch must not fail the save. */
    if (isAvatarUrl(media.url)) continue;
    if (seen.has(media.url)) continue;
    seen.add(media.url);
    const request: CollectedMediaRequest = { url: media.url };
    if (media.type === "file") {
      request.directFile = true;
      if (media.filename) request.filename = media.filename;
      if (media.mimeType) request.mimeType = media.mimeType;
    }
    out.push(request);
  }
  return out;
}

export function collectMediaUrls(
  rawJson: RawJson | null,
  opts: { includeVideo: boolean },
): Array<string> {
  return collectMediaRequests(rawJson, opts).map((media) => media.url);
}

/** How much of a finished post's media the download gave up on, or null when nothing is missing. Videos have their own task and record. */
export function lostCaptureMedia(
  save: Pick<Save, "files" | "rawJson">,
): { expected: number; found: number } | null {
  const exhausted = save.rawJson?.capture?.extras?.mediaFetchExhausted;
  if (!exhausted) return null;
  const urls = collectMediaUrls(save.rawJson, { includeVideo: false }).filter(
    (url) => !isGithubGeneratedOpenGraph(url),
  );
  /* A re-harvest can change every URL, so the record caps how many files count as missing. */
  const lost = Math.min(
    missingMediaUrls(urls, save.files ?? []).length,
    exhausted.urls.length,
  );
  if (lost === 0) return null;
  return { expected: urls.length, found: urls.length - lost };
}

/** Harvested post media are named `image-N` or `video-N`; only a direct file carries its own name and type. */
export function fetchedFileKind(
  file: { filename: string; mimeType?: string | null },
  directFile: boolean,
): SaveFile["kind"] {
  if (directFile) {
    return storageKindForFormat(
      classifyLibraryFile(file.filename, file.mimeType),
    );
  }
  return file.filename.startsWith("video") ? VIDEO_KIND : IMAGE_KIND;
}

const DIRECT_FILE_KINDS = new Set([
  "audio",
  "document",
  "file",
  "font",
  "text_file",
]);

export function missingMediaUrls(
  urls: Array<string>,
  files: ReadonlyArray<SaveFile>,
): Array<string> {
  if (urls.length === 0) {
    return [];
  }
  const mediaFiles = files.filter(
    (f) =>
      isOriginalImageKind(f.kind) ||
      f.kind === VIDEO_KIND ||
      inferKindFromFilename(f.path) === VIDEO_KIND,
  );
  /* A direct file always records its URL, so it only counts by that URL: a document added by hand must not stand in for a missing image. */
  const mapped = new Set(
    [
      ...mediaFiles,
      ...files.filter((f) => DIRECT_FILE_KINDS.has(f.kind)),
    ].flatMap((f) =>
      f.sourceUrl !== null &&
      f.sourceUrl !== undefined &&
      f.sourceUrl.length > 0
        ? [f.sourceUrl]
        : [],
    ),
  );
  if (mapped.size > 0) {
    return urls.filter((u) => !mapped.has(u));
  }
  if (mediaFiles.length >= urls.length) return [];
  return urls;
}
