import type { Source } from "@pond/schema/db";
import { majorityMediaType } from "@pond/schema/media-type";
import { walkCaptureMedia } from "@pond/schema/raw";
import type { Capture } from "@pond/schema/raw";
import type { EnqueueItem } from "../pipeline/enqueue-input";
import { LIST_SEED_EXTRACTOR } from "../pipeline/harvest-freshness";
import type { EnqueueSeed } from "../pipeline/seed";
import { hasDirectVideoExtension } from "../pipeline/specs";
import { saveAuthorFrom } from "../pipeline/ytdlp-author";
import type { ListEntry } from "../refresh/harvest/list-types";
import { pickRecovery } from "./sync-recovery";
import type { SyncRecovery } from "./sync-recovery";

/**
 * yt-dlp opens the post with the Account's cookies and nothing paces it but the harvest before it. A Save whose
 * video needs yt-dlp keeps that harvest, so an import never opens posts faster than the Source's own limits.
 */
function needsYtDlp(capture: Capture): boolean {
  return walkCaptureMedia(capture).some(
    (media) => media.type === "video" && !hasDirectVideoExtension(media.url),
  );
}

/** A Cosmos element often credits nobody, and its page names no author either, so a harvest would add none. */
const AUTHOR_OPTIONAL: ReadonlySet<Source> = new Set(["cosmos"]);

/** A Seed from the post a list walk already read, or null when the Save still needs its own harvest. */
export function seedFromListEntry(
  source: Source,
  entry: ListEntry,
  now = new Date(),
): EnqueueSeed | null {
  const { capture } = entry;
  if (!capture) return null;
  const author = saveAuthorFrom(capture);
  if (author === "[deleted]") return null;
  if (!author && !AUTHOR_OPTIONAL.has(source)) return null;
  if (!capture.title && !capture.description && capture.media.length === 0) {
    return null;
  }
  if (needsYtDlp(capture)) return null;
  const publishedAt = Date.parse(capture.publishedAt ?? "");
  return {
    rawJson: {
      capture,
      extractorId: `${source}${LIST_SEED_EXTRACTOR}`,
      extractedAt: now.toISOString(),
    },
    title: capture.title ?? null,
    description: capture.description ?? null,
    author,
    mediaUrl: capture.media[0]?.url ?? null,
    mediaType: majorityMediaType(
      capture.media.map((m) => (m.type === "video" ? "video" : "image")),
    ),
    publishedAt: Number.isFinite(publishedAt) ? new Date(publishedAt) : null,
    lang: capture.lang ?? null,
  };
}

/** Saves the walk found again that still wait for their post or failed, and that a Seed can now finish. */
export function listRecovery(
  source: Source,
  entries: ReadonlyArray<ListEntry>,
  recovery: SyncRecovery,
  fresh: ReadonlyArray<ListEntry>,
): Array<ListEntry> {
  return pickRecovery(
    entries,
    recovery,
    {
      sourceId: (entry) => entry.sourceId,
      seed: (entry) => seedFromListEntry(source, entry),
    },
    new Set(fresh.map((entry) => entry.sourceId)),
  );
}

export function listQueueItem(source: Source, entry: ListEntry): EnqueueItem {
  const item: EnqueueItem = { url: entry.url };
  const seed = seedFromListEntry(source, entry);
  if (seed) item.seed = seed;
  if (entry.listKinds) item.listKinds = entry.listKinds;
  return item;
}
