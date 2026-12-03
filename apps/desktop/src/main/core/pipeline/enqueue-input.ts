import type { ListKind, Source } from "@pond/schema/db";
import { mergeListKinds } from "@pond/schema/list-kinds";
import { GITHUB_REPO_PATTERN } from "@pond/schema/sources";
import type { ImportableCookie } from "../refresh/harvest-window/session";
import { classifyUrlToSource } from "./extractors";
import { listKindsFromTrigger } from "./list-kinds";
import type { EnqueueSeed } from "./seed";
import type { FollowShortLink } from "./short-links";
import { sourceIdFromUrl } from "./url";

export interface EnqueueItem {
  url: string;
  seed?: EnqueueSeed;
  listKinds?: Array<ListKind>;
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

/** Substack's share links wrap the publication's own post address. */
const OPEN_SUBSTACK_POST =
  /^open\.substack\.com\/pub\/([a-z0-9-]+)\/p\/([A-Za-z0-9_-]+)\/?$/i;

/** Twitter's old mobile hosts serve the same posts and profiles. */
const TWITTER_MOBILE_HOST = /^mobile\.(x\.com|twitter\.com)$/;

export function normalizeUrl(rawUrl: string): string {
  try {
    const url = new URL(rawUrl);
    url.hash = "";
    url.hostname = url.hostname.replace(TWITTER_MOBILE_HOST, "$1");
    for (const key of Array.from(url.searchParams.keys())) {
      if (
        key.startsWith("utm_") ||
        key === "fbclid" ||
        key === "igshid" ||
        key === "si"
      ) {
        url.searchParams.delete(key);
      }
    }
    const repo = GITHUB_REPO_PATTERN.exec(url.href)?.[1];
    /** GitHub repo names are case-insensitive, so every spelling of a repo lands on one save. */
    if (repo) return `https://github.com/${repo.toLowerCase()}`;
    const shared = OPEN_SUBSTACK_POST.exec(`${url.host}${url.pathname}`);
    if (shared) return `https://${shared[1]}.substack.com/p/${shared[2]}`;
    return url.toString();
  } catch {
    return rawUrl;
  }
}

/** The Source identity enqueue matches existing Saves on, or null when no Source takes the URL. */
export function saveIdentityForUrl(
  rawUrl: string,
): Pick<EnqueueCandidate, "url" | "source" | "sourceId"> | null {
  const url = normalizeUrl(rawUrl);
  const { source } = classifyUrlToSource(url);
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
