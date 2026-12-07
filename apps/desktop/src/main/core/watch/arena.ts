import type { WatchKind } from "@pond/schema/db";
import log from "electron-log/main.js";
import { z } from "zod";
import { governed } from "../pipeline/request-pace";
import type { RequestPace } from "../pipeline/request-pace";
import type { FetchWatchPage, WatchEntry, WatchHarvestResult } from "./types";

/**
 * Are.na watch listing via the public v3 API. No auth, no window.
 * @remarks v2 is being wound down: its user-contents endpoint 301s to a disabled route that returns 410 Gone.
 */

const API_BASE = "https://api.are.na/v3";
const REQUEST_TIMEOUT_MS = 15_000;
const PER_PAGE = 60;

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

function contentsUrl(kind: "channel" | "user" | "group", slug: string): string {
  const s = encodeURIComponent(slug);
  if (kind === "channel") {
    return `${API_BASE}/channels/${s}/contents?per=${PER_PAGE}&sort=position_desc`;
  }
  const path = kind === "user" ? "users" : "groups";
  return `${API_BASE}/${path}/${s}/contents?per=${PER_PAGE}&sort=created_at_desc`;
}

export async function listArenaWatch(
  handle: string,
  kind?: WatchKind,
  signal?: AbortSignal,
  fetchPage: FetchWatchPage = fetch,
): Promise<WatchHarvestResult> {
  const order: Array<"channel" | "user" | "group"> =
    kind === "user"
      ? ["user"]
      : kind === "group"
        ? ["group"]
        : kind === "channel"
          ? ["channel"]
          : ["channel", "user"];

  const pace = governed("arena", signal);
  let allNotFound = true;
  for (const k of order) {
    const res = await fetchContents(contentsUrl(k, handle), pace, fetchPage);
    if (res.ok) return { ok: true, entries: entriesFromContents(res.value) };
    if (res.status === 429) return { ok: false, reason: "rate_limited" };
    if (res.status !== 404) allNotFound = false;
  }
  if (allNotFound) return { ok: false, reason: "not_found" };
  return { ok: false, reason: "unavailable" };
}
