import { tasks } from "@pond/schema/db";
import type { MediaType, NewSave, Source } from "@pond/schema/db";
import { domainFromUrl } from "@pond/schema/domain";
import { majorityMediaType } from "@pond/schema/media-type";
import { walkCaptureMedia } from "@pond/schema/raw";
import { classifyLibraryFile } from "@shared/file-format";
import { arenaLinkUrl, isWebPageSave } from "@shared/web-page-save";
import log from "electron-log/main.js";
import { ulid } from "ulid";
import { getDb } from "../../../db";
import type { TransferOptions } from "../../../lib/download-transfer";
import { persistSave } from "../../persist-save";
import { isPartitionSignedIn } from "../../refresh/harvest-window/session";
import { withLinkedPageCapture } from "../../refresh/harvest/arena/api";
import { captureFromSource } from "../../refresh/harvest/capture";
import { narrowToSplit, postSourceId } from "../../split-save-plan";
import { extractorFor, resolveExtractor } from "../extractors";
import type { Capture, RawJson } from "../extractors/types";
import { isFreshHarvest } from "../harvest-freshness";
import { applyImportFilter, applyListFilter } from "../import-filter";
import { maxAttemptsFor } from "../specs";
import { saveAuthorFrom, withYtdlpAuthor } from "../ytdlp-author";
import { readSave } from "./apply";
import { splitArticle } from "./article-document";
import { keepsCurrentTitle } from "./harvest-title";

interface HarvestPayload {
  force?: boolean;
  /** Reuses the stored Are.na block and reads only the page it links to, so the harvest costs no Are.na request. */
  linkedPage?: boolean;
}

interface HarvestContext extends TransferOptions {
  /** This run's 1-based attempt, and the task's limit. */
  attempt?: number;
  maxAttempts?: number;
}

export async function runHarvestMetadata(
  saveId: string,
  payload: HarvestPayload = {},
  ctx: HarvestContext = {},
): Promise<void> {
  const save = await readSave(saveId);
  if (!save) return;

  if (!payload.force && isFreshHarvest(save.rawJson)) {
    log.debug(
      "[pond pipeline:harvest] fresh capture present, skipping",
      saveId,
    );
    await applyImportFilter(save);
    return;
  }
  if (await applyListFilter(save)) return;

  const extractor = extractorFor(save.source) ?? resolveExtractor(save.url);
  const stored = save.rawJson?.capture;
  const harvested =
    payload.linkedPage && save.source === "arena" && stored
      ? await withLinkedPageCapture(stored, ctx.signal)
      : save.source === "web" || save.source === "local"
        ? await extractor.extract({
            url: new URL(save.url),
            signal: ctx.signal,
          })
        : await captureFromSource({
            url: save.url,
            source: save.source,
            sourceId: postSourceId(save),
            accountId: save.accountId,
            reportActivity: ctx.reportActivity,
            isSignedIn: isPartitionSignedIn,
            signal: ctx.signal,
          });
  const { capture: extracted, files } = splitArticle(
    withYtdlpAuthor(harvested, save.rawJson?.ytdlp),
  );
  const capture = preserveReharvestMedia(extracted, stored);

  const harvestedRaw: RawJson = {
    capture,
    extractorId: extractor.id,
    extractedAt: new Date().toISOString(),
  };
  if (save.rawJson?.ytdlp) harvestedRaw.ytdlp = save.rawJson.ytdlp;
  const rawJson = narrowToSplit(harvestedRaw, save.rawJson?.split);

  const pageUrl = arenaLinkUrl(rawJson.capture) ?? save.url;
  const patch = buildSavePatch(rawJson.capture, rawJson, pageUrl, save.source);
  if (pageUrl !== save.url) patch.url = pageUrl;
  if (keepsCurrentTitle(save.title, rawJson.capture)) delete patch.title;
  const updated = await persistSave(saveId, patch, {
    actorReason: `harvest:${extractor.id}`,
    ...files,
  });
  if (save.source !== "web" && isWebPageSave({ ...save, url: pageUrl })) {
    await addArchiveTask(saveId);
  }
  log.info("[pond pipeline:harvest] captured", {
    saveId,
    extractor: extractor.id,
    media: walkCaptureMedia(rawJson.capture).length,
  });
  if (updated) await applyImportFilter(updated);
}

/** Charged to the web budget: the archive loads the linked site, so its failures must not trip the harvesting Source's breaker. */
async function addArchiveTask(saveId: string): Promise<void> {
  const db = await getDb();
  const now = new Date();
  db.insert(tasks)
    .values({
      id: ulid(),
      saveId,
      source: "web",
      op: "archive_page",
      status: "pending",
      attempts: 0,
      maxAttempts: maxAttemptsFor("archive_page"),
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
    })
    .onConflictDoNothing()
    .run();
}

/**
 * A medialess re-harvest of the same content keeps the previous evidence instead of erasing it.
 * @remarks Only GitHub merges the media itself, because a resolving repository page always serves an og card, while other sources can genuinely lose media. A GitHub harvest that reads no media retries, so this merge applies to the Capture its last attempt keeps.
 */
export function preserveReharvestMedia(
  capture: Capture,
  stored: Capture | undefined,
): Capture {
  const profile = preserveProfileIdentity(capture, stored);
  const merged = mergeRepositoryMedia(profile, stored);
  return carryExhaustionMarker(merged, stored);
}

/** A sparse unauthenticated profile re-read fills gaps from the extension seed instead of replacing it. */
function preserveProfileIdentity(
  capture: Capture,
  stored: Capture | undefined,
): Capture {
  if (!capture.extras?.profile || !stored) return capture;
  const author = capture.author ?? stored.author;
  const sparseIdentity =
    !capture.author?.name &&
    !capture.author?.avatarUrl &&
    capture.media.length === 0;
  return {
    ...capture,
    title: sparseIdentity
      ? (stored.title ?? capture.title)
      : (capture.title ?? stored.title),
    description: capture.description ?? stored.description,
    author: author
      ? {
          name: capture.author?.name ?? stored.author?.name,
          handle: capture.author?.handle ?? stored.author?.handle,
          avatarUrl: capture.author?.avatarUrl ?? stored.author?.avatarUrl,
          profileUrl: capture.author?.profileUrl ?? stored.author?.profileUrl,
          verified: capture.author?.verified ?? stored.author?.verified,
        }
      : undefined,
    /** A seeded or re-read profile never keeps media: original media would replace the rendered identity card as the thumbnail. */
    media: [],
    extras: {
      ...capture.extras,
      profile: {
        followers:
          capture.extras.profile.followers ?? stored.extras?.profile?.followers,
        following:
          capture.extras.profile.following ?? stored.extras?.profile?.following,
        posts: capture.extras.profile.posts ?? stored.extras?.profile?.posts,
      },
    },
  };
}

function mergeRepositoryMedia(
  capture: Capture,
  stored: Capture | undefined,
): Capture {
  if (capture.source !== "github") return capture;
  if (capture.extras?.profile) return capture;
  if (!stored || stored.id !== capture.id) return capture;
  if (walkCaptureMedia(capture).length > 0) return capture;
  const media = walkCaptureMedia(stored).map((entry) => ({ ...entry }));
  if (media.length === 0) return capture;
  return { ...capture, media };
}

/** Only fetch_blobs clears the marker, so a harvest whose fetch never finishes can't hide lost media. */
function carryExhaustionMarker(
  capture: Capture,
  stored: Capture | undefined,
): Capture {
  if (!stored || stored.id !== capture.id) return capture;
  const exhausted = stored.extras?.mediaFetchExhausted;
  if (!exhausted) return capture;
  return {
    ...capture,
    extras: { ...capture.extras, mediaFetchExhausted: exhausted },
  };
}

export function directFileMediaType(capture: Capture): MediaType | null {
  const file = capture.media.find(
    (media) => media.type === "file" && media.url === capture.url,
  );
  if (!file) return null;
  return classifyLibraryFile(file.filename ?? file.url, file.mimeType)
    .mediaType;
}

function buildSavePatch(
  capture: Capture,
  rawJson: RawJson,
  pageUrl: string,
  source: Source,
): Partial<NewSave> {
  const media = walkCaptureMedia(capture);
  const mediaUrl = capture.media[0]?.url ?? media[0]?.url ?? null;
  const mediaType =
    directFileMediaType(capture) ??
    (isWebPageSave({ source, url: pageUrl })
      ? "link"
      : majorityMediaType(
          capture.media.map((m) => (m.type === "video" ? "video" : "image")),
        ));

  const patch: Partial<NewSave> = {
    rawJson,
    title: capture.title ?? null,
    description: capture.description ?? null,
    author: saveAuthorFrom(capture),
    lang: capture.lang ?? null,
    publishedAt: capture.publishedAt ? safeDate(capture.publishedAt) : null,
    mediaUrl,
    mediaType,
    siteName: domainFromUrl(pageUrl),
  };
  return patch;
}

function safeDate(value: string): Date | null {
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? new Date(ms) : null;
}
