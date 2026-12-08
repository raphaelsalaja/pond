import type { WatchKind } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import { governed } from "../pipeline/request-pace";
import type { RequestPace } from "../pipeline/request-pace";
import type {
  FetchWatchPage,
  WatchDepth,
  WatchEntry,
  WatchHarvestResult,
} from "./types";

/**
 * Are.na watch listing via the public v3 API. No auth, no window.
 * @remarks v2 is being wound down: its user-contents endpoint 301s to a disabled route that returns 410 Gone.
 */

const API_BASE = "https://api.are.na/v3";
const REQUEST_TIMEOUT_MS = 15_000;
const PER_PAGE = 60;
/** Bounds an older-posts walk at 6,000 blocks. */
const MAX_OLDER_PAGES = 100;

const ArenaV3ItemSchema = z.object({
  id: z.union([z.number(), z.string()]).nullish().catch(null),
  base_type: z.string().nullish().catch(null),
  type: z.string().nullish().catch(null),
  created_at: z.string().nullish().catch(null),
  connection: z
    .object({ connected_at: z.string().nullish().catch(null) })
    .nullish()
    .catch(null),
});

const ArenaContentsSchema = z.object({
  data: z.array(ArenaV3ItemSchema).nullish().catch(null),
  meta: z
    .object({ has_more_pages: z.boolean().nullish().catch(null) })
    .nullish()
    .catch(null),
});

type ArenaContentsResponse = z.infer<typeof ArenaContentsSchema>;

type FetchResult =
  | { ok: true; value: ArenaContentsResponse }
  | { ok: false; status: number };

async function fetchContents(
  url: string,
  pace: RequestPace,
  fetchPage: FetchWatchPage,
): Promise<FetchResult> {
  let res: Response;
  try {
    res = await pace(() =>
      fetchPage(url, {
        credentials: "omit",
        headers: { accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      }),
    );
  } catch (error) {
    log.warn("[pond watch:arena] fetch failed", url, error);
    return { ok: false, status: 0 };
  }
  if (!res.ok) return { ok: false, status: res.status };
  try {
    return { ok: true, value: ArenaContentsSchema.parse(await res.json()) };
  } catch {
    return { ok: false, status: res.status };
  }
}

function entriesFromContents(value: ArenaContentsResponse): Array<WatchEntry> {
  const withTime: Array<{ entry: WatchEntry; at: number }> = [];
  for (const item of value.data ?? []) {
    const rawId = item?.id;
    const id = rawId !== null && rawId !== undefined ? String(rawId) : null;
    if (!id) {
      continue;
    }
    const cls = (item.base_type ?? item.type ?? "").toLowerCase();
    if (cls === "channel") continue;
    const stamp = item.connection?.connected_at ?? item.created_at ?? null;
    withTime.push({
      entry: { url: `https://www.are.na/block/${id}`, sourceId: id },
      at: stamp ? Date.parse(stamp) : 0,
    });
  }
  withTime.sort((a, b) => b.at - a.at);
  return withTime.map((x) => x.entry);
}

type ContentsKind = "channel" | "user" | "group";

function contentsUrl(kind: ContentsKind, slug: string, page = 1): string {
  const s = encodeURIComponent(slug);
  const paging = page > 1 ? `&page=${page}` : "";
  if (kind === "channel") {
    return `${API_BASE}/channels/${s}/contents?per=${PER_PAGE}&sort=position_desc${paging}`;
  }
  const path = kind === "user" ? "users" : "groups";
  return `${API_BASE}/${path}/${s}/contents?per=${PER_PAGE}&sort=created_at_desc${paging}`;
}

/** Reads the pages after the first until Are.na says there are no more; a failed page ends the walk with what it has. */
async function olderPages(
  kind: ContentsKind,
  slug: string,
  first: ArenaContentsResponse,
  pace: RequestPace,
  fetchPage: FetchWatchPage,
): Promise<Array<WatchEntry>> {
  const entries = entriesFromContents(first);
  const seen = new Set(entries.map((entry) => entry.sourceId));
  let current = first;
  for (let page = 2; page <= MAX_OLDER_PAGES; page += 1) {
    const rows = current.data ?? [];
    const hasMore = current.meta?.has_more_pages;
    if (hasMore === false || (hasMore !== true && rows.length < PER_PAGE)) {
      break;
    }
    const res = await fetchContents(
      contentsUrl(kind, slug, page),
      pace,
      fetchPage,
    );
    if (!res.ok) break;
    current = res.value;
    for (const entry of entriesFromContents(current)) {
      if (seen.has(entry.sourceId)) continue;
      seen.add(entry.sourceId);
      entries.push(entry);
    }
  }
  return entries;
}

export async function listArenaWatch(
  handle: string,
  kind?: WatchKind,
  signal?: AbortSignal,
  fetchPage: FetchWatchPage = fetch,
  depth: WatchDepth = "latest",
  pace: RequestPace = governed("arena", signal),
): Promise<WatchHarvestResult> {
  const order: Array<ContentsKind> =
    kind === "user"
      ? ["user"]
      : kind === "group"
        ? ["group"]
        : kind === "channel"
          ? ["channel"]
          : ["channel", "user"];

  let allNotFound = true;
  for (const k of order) {
    const res = await fetchContents(contentsUrl(k, handle), pace, fetchPage);
    if (res.ok) {
      return {
        ok: true,
        entries:
          depth === "older"
            ? await olderPages(k, handle, res.value, pace, fetchPage)
            : entriesFromContents(res.value),
      };
    }
    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    if (res.status !== 404) allNotFound = false;
  }
  if (allNotFound) return { ok: false, reason: "not_found" };
  return { ok: false, reason: "unavailable" };
}
