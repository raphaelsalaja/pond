import type { ListKind, Source } from "@pond/schema/db";
import { mergeListKinds } from "@pond/schema/list-kinds";
import type { ImportableCookie } from "../refresh/harvest-window/session";
import { classifyUrl } from "./extractors/classify";
import { listKindsFromTrigger } from "./list-kinds";
import type { EnqueueSeed } from "./seed";
import type { FollowShortLink } from "./short-links";
import { normalizeUrl, sourceIdFromUrl } from "./url";

export { normalizeUrl };

export interface EnqueueItem {
  url: string;
  seed?: EnqueueSeed;
  listKinds?: Array<ListKind>;
}

/** When an import last checked the disk for Saves the index lacks, in epoch milliseconds. */
export interface DiskCheck {
  at: number;
}

export interface EnqueueOptions {
  trigger?: string;
  force?: boolean;
  seed?: EnqueueSeed;
  accountId?: string | null;
  /** Keep the current account owner when false. The default is true. */
  adoptOrphaned?: boolean;
  generationId?: string | null;
  cookies?: Array<ImportableCookie>;
  listKinds?: Array<ListKind>;
  /** Answers for the network when a short link needs its real address. */
  followShortLink?: FollowShortLink;
  /** Shared by the links of one import. Without it, every new link checks the disk. */
  diskCheck?: DiskCheck;
  /**
   * For a list walk that stops at posts Pond knows. The items come newest first, so storing the oldest group first
   * leaves the missing posts at the top of the list, where the next walk finds them, when Pond quits partway.
   * Downloads follow the order of storing, so every other caller leaves this out and gets the newest first.
   */
  storeOldestFirst?: boolean;
}

export interface EnqueueCandidate {
  url: string;
  source: Source;
  sourceId: string;
  seed?: EnqueueSeed;
  listKinds: Array<ListKind>;
}

export interface NormalizedEnqueueItems {
  candidates: Array<EnqueueCandidate>;
  failed: number;
}

/** The Source identity enqueue matches existing Saves on, or null when no Source takes the URL. */
export function saveIdentityForUrl(
  rawUrl: string,
): Pick<EnqueueCandidate, "url" | "source" | "sourceId"> | null {
  const url = normalizeUrl(rawUrl);
  const source = classifyUrl(url);
  if (!source) return null;
  const sourceId = sourceIdFromUrl(source, url);
  return sourceId ? { url, source, sourceId } : null;
}

/** Identity keys older Libraries may use for the same profile URL. */
export function legacyProfileIdentities(
  candidate: Pick<EnqueueCandidate, "url" | "source" | "sourceId">,
): Array<Pick<EnqueueCandidate, "source" | "sourceId">> {
  if (!candidate.sourceId.startsWith("profile:")) return [];
  const legacy: Array<Pick<EnqueueCandidate, "source" | "sourceId">> = [
    { source: "web", sourceId: candidate.url },
  ];
  if (candidate.source === "cosmos") {
    legacy.push({
      source: "cosmos",
      sourceId: candidate.sourceId.slice("profile:".length),
    });
  }
  return legacy.filter(
    (identity) =>
      !(
        identity.source === candidate.source &&
        identity.sourceId === candidate.sourceId
      ),
  );
}

export function enqueueCandidateKey(
  candidate: Pick<EnqueueCandidate, "source" | "sourceId">,
): string {
  return `${candidate.source}\u0000${candidate.sourceId}`;
}

export function normalizeEnqueueItems(
  items: ReadonlyArray<EnqueueItem>,
  trigger: string | undefined,
): NormalizedEnqueueItems {
  const candidates: Array<EnqueueCandidate> = [];
  const byKey = new Map<string, EnqueueCandidate>();
  let failed = 0;

  for (const item of items) {
    const identity = saveIdentityForUrl(item.url);
    if (!identity) {
      failed += 1;
      continue;
    }
    const { url, source, sourceId } = identity;
    const listKinds = mergeListKinds(
      item.listKinds,
      listKindsFromTrigger(trigger),
    );
    const key = enqueueCandidateKey({ source, sourceId });
    const previous = byKey.get(key);
    if (previous) {
      previous.listKinds = mergeListKinds(previous.listKinds, listKinds);
      continue;
    }
    const candidate: EnqueueCandidate = {
      url,
      source,
      sourceId,
      listKinds,
    };
    if (item.seed) candidate.seed = item.seed;
    byKey.set(key, candidate);
    candidates.push(candidate);
  }

  return { candidates, failed };
}
