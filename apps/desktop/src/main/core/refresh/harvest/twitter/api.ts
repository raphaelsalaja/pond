/// <reference lib="dom" />

import type { BookmarksCapture } from "./graphql";
import type {
  BookmarksHarvestArgs,
  BookmarksHarvestResult,
  HarvestStats,
} from "./list";

interface BookmarksRequestTemplate {
  url: string;
  method: string;
  headers: Record<string, string>;
}

declare global {
  var __pondBookmarksRequest: BookmarksRequestTemplate | null | undefined;
  var __pondLikesRequest: BookmarksRequestTemplate | null | undefined;
  var __pondBookmarkFolderRequest: BookmarksRequestTemplate | null | undefined;
}

interface BookmarksVariables {
  cursor?: string;
}

/** Legacy responses name fields `entryId` and `type`; x-web responses name them `entry_id` and `__typename`. */
interface TimelineEntry {
  entryId?: string;
  entry_id?: string;
  content?: { value?: string };
}

interface TimelineInstruction {
  type?: string;
  __typename?: string;
  entries?: Array<TimelineEntry>;
}

interface Timeline {
  timeline?: { instructions?: Array<TimelineInstruction> };
}

interface BookmarksResponse {
  data?: {
    bookmark_timeline_v2?: Timeline;
    bookmark_collection_timeline?: Timeline;
    user?: { result?: { timeline_v2?: Timeline; timeline?: Timeline } };
    user_result_by_rest_id?: {
      result?: { favorites_by_time_timeline_v2?: Timeline };
    };
  };
}

interface BookmarksApiDebug {
  pages: number;
  tweets: number;
  reason:
    | "auth_required"
    | "no_request"
    | "http_error"
    | "parse_error"
    | "empty"
    | "exhausted"
    | "rate_limited";
  firstStatus?: number;
}

export type BookmarksApiResult =
  | (BookmarksHarvestResult & { ok: true; apiDebug?: BookmarksApiDebug })
  | { ok: false; reason: "auth_required" }
  /** HTTP 429 / exhausted budget: the caller must back off and must not escalate to the noisier scroll path. */
  | { ok: false; reason: "rate_limited"; retryAfterSec: number | null }
  | { ok: false; reason: "fallback"; detail: string };

const MAX_PAGES = 2000;

export function buildBookmarksApiExpression(
  args: BookmarksHarvestArgs,
): string {
  return buildTwitterListApiExpression(args, "bookmarks");
}

export function buildLikesApiExpression(args: BookmarksHarvestArgs): string {
  return buildTwitterListApiExpression(args, "likes");
}

export function buildBookmarkFolderApiExpression(
  args: BookmarksHarvestArgs,
): string {
  return buildTwitterListApiExpression(args, "folder");
}

type TwitterListKind = "bookmarks" | "likes" | "folder";

function buildTwitterListApiExpression(
  args: BookmarksHarvestArgs,
  kind: TwitterListKind,
): string {
  const fnSrc = `(${inPageBookmarksApi.toString()})`;
  const enriched = {
    ...args,
    kind,
    maxPages: MAX_PAGES,
  };
  return `(async () => {
    const args = ${JSON.stringify(enriched)};
    try { return await ${fnSrc}(args); }
    catch (e) { return { ok: false, reason: 'fallback', detail: 'threw:' + String(e) }; }
  })()`;
}

async function inPageBookmarksApi(
  args: BookmarksHarvestArgs & {
    kind?: TwitterListKind;
    maxPages: number;
  },
): Promise<BookmarksApiResult> {
  if (
    location.pathname.startsWith("/i/flow/login") ||
    location.pathname.startsWith("/login") ||
    location.pathname.startsWith("/i/flow/signup") ||
    location.pathname.startsWith("/i/jf/onboarding")
  ) {
    return { ok: false, reason: "auth_required" };
  }

  const sleep = (ms: number): Promise<void> =>
    new Promise((r) => {
      setTimeout(r, ms);
    });
  const isVariables = (value: unknown): value is BookmarksVariables =>
    Object(value) === value;
  const isResponse = (value: unknown): value is BookmarksResponse =>
    Object(value) === value;

  const retryAfterFromHeaders = (res: Response): number | null => {
    const retryAfter = res.headers.get("retry-after");
    if (retryAfter) {
      const n = Number(retryAfter);
      if (Number.isFinite(n)) return Math.max(0, n);
      const when = Date.parse(retryAfter);
      if (Number.isFinite(when)) {
        return Math.max(0, Math.round((when - Date.now()) / 1000));
      }
    }
    const reset = res.headers.get("x-rate-limit-reset");
    if (reset) {
      const epoch = Number(reset);
      if (Number.isFinite(epoch)) {
        const ms = epoch > 1e12 ? epoch : epoch * 1000;
        return Math.max(0, Math.round((ms - Date.now()) / 1000));
      }
    }
    return null;
  };

  const getRequest = (): BookmarksRequestTemplate | null => {
    const req =
      args.kind === "likes"
        ? globalThis.__pondLikesRequest
        : args.kind === "folder"
          ? globalThis.__pondBookmarkFolderRequest
          : globalThis.__pondBookmarksRequest;
    return req?.url ? req : null;
  };

  /** x-web renders the first page on the server, so the page only sends a request Pond can copy once it scrolls toward the second page. */
  let template = getRequest();
  const waitStart = Date.now();
  const waitDeadline = waitStart + 20_000;
  let lastNudge = waitStart;
  while (!template && Date.now() < waitDeadline) {
    if (Date.now() - lastNudge > 1500) {
      lastNudge = Date.now();
      try {
        window.scrollBy({ top: 2000, behavior: "instant" });
      } catch {
        /** The nudge only hurries the page; the wait loop still times out without it. */
      }
    }
    await sleep(250);
    template = getRequest();
  }
  if (!template) {
    return { ok: false, reason: "fallback", detail: "no_request" };
  }

  let base: URL;
  try {
    base = new URL(template.url, location.origin);
  } catch {
    return { ok: false, reason: "fallback", detail: "bad_url" };
  }

  let baseVariables: BookmarksVariables = {};
  try {
    const raw = base.searchParams.get("variables");
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isVariables(parsed)) {
        baseVariables = parsed;
      }
    }
  } catch {
    /** Unparseable variables start the walk from the first page. */
  }

  const headers: Record<string, string> = {};
  for (const [k, v] of Object.entries(template.headers ?? {})) {
    headers[k] = v;
  }
  if (!("accept" in headers)) headers.accept = "*/*";

  const buildUrl = (cursor: string | null): string => {
    const vars = { ...baseVariables };
    if (cursor) vars.cursor = cursor;
    else delete vars.cursor;
    const u = new URL(base.toString());
    u.searchParams.set("variables", JSON.stringify(vars));
    return u.toString();
  };

  const addedEntries = (json: BookmarksResponse): Array<TimelineEntry> => {
    const user = json.data?.user?.result;
    const ins =
      json.data?.bookmark_timeline_v2?.timeline?.instructions ??
      json.data?.bookmark_collection_timeline?.timeline?.instructions ??
      json.data?.user_result_by_rest_id?.result?.favorites_by_time_timeline_v2
        ?.timeline?.instructions ??
      user?.timeline_v2?.timeline?.instructions ??
      user?.timeline?.timeline?.instructions;
    if (!Array.isArray(ins)) {
      return [];
    }
    const out: Array<TimelineEntry> = [];
    for (const ix of ins) {
      const kind = ix.type ?? ix.__typename;
      if (kind !== "TimelineAddEntries" || !Array.isArray(ix.entries)) {
        continue;
      }
      out.push(...ix.entries);
    }
    return out;
  };
  const extractCursor = (json: BookmarksResponse): string | null => {
    for (const e of addedEntries(json)) {
      if (!(e.entryId ?? e.entry_id)?.startsWith("cursor-bottom")) continue;
      if (e.content?.value !== undefined) return e.content.value;
    }
    return null;
  };
  const pageTweetIds = (json: BookmarksResponse): Array<string> => {
    const ids: Array<string> = [];
    for (const e of addedEntries(json)) {
      const entryId = e.entryId ?? e.entry_id;
      if (entryId?.startsWith("tweet-")) {
        ids.push(entryId.slice("tweet-".length));
      }
    }
    return ids;
  };

  const stats: HarvestStats = {
    seen: 0,
    fresh: 0,
    articles: 0,
    captures: 0,
    scrolls: 0,
    phase: "scroll",
    updatedAt: Date.now(),
  };
  globalThis.__pondHarvestStats = stats;

  const captures: Array<BookmarksCapture> = [];
  const known = new Set<string>((args.knownIds ?? []).map(String));
  const earlyStopEnabled = known.size > 0;
  const STOP_AFTER_KNOWN_PAGES = 2;
  let knownPageStreak = 0;
  /** The copied request may already be for a later page; start from the first so server-rendered posts aren't skipped. */
  const firstCursor: string | null = null;
  let resuming = args.resumeCursor !== undefined;
  let cursor = args.resumeCursor ?? firstCursor;
  let prevCursor: string | null = null;
  let pages = 0;
  let tweetTotal = 0;
  let firstStatus: number | undefined;
  let reason: BookmarksApiDebug["reason"] = "exhausted";

  while (pages < args.maxPages) {
    const url = buildUrl(cursor);
    let res: Response;
    try {
      res = await fetch(url, {
        method: template.method || "GET",
        headers,
        credentials: "include",
      });
    } catch {
      if (pages === 0) {
        return { ok: false, reason: "fallback", detail: "fetch_threw" };
      }
      reason = "http_error";
      break;
    }
    if (pages === 0) firstStatus = res.status;
    if (!res.ok) {
      if (res.status === 429) {
        if (pages > 0) {
          reason = "rate_limited";
          break;
        }
        return {
          ok: false,
          reason: "rate_limited",
          retryAfterSec: retryAfterFromHeaders(res),
        };
      }
      if (pages === 0 && resuming) {
        /** A stored cursor can expire between runs; read the list from the top instead. */
        resuming = false;
        cursor = firstCursor;
        continue;
      }
      if (pages === 0) {
        return {
          ok: false,
          reason: "fallback",
          detail: `http_${res.status}`,
        };
      }
      reason = "http_error";
      break;
    }

    const body = await res.text();
    let json: BookmarksResponse;
    try {
      const parsed: unknown = JSON.parse(body);
      json = isResponse(parsed) ? parsed : {};
    } catch {
      if (pages === 0) {
        return { ok: false, reason: "fallback", detail: "parse_error" };
      }
      reason = "parse_error";
      break;
    }

    const ids = pageTweetIds(json);
    const tweets = ids.length;
    const next = extractCursor(json);
    captures.push({ url, body, status: res.status });
    pages += 1;
    tweetTotal += tweets;

    stats.seen = tweetTotal;
    stats.captures = pages;
    stats.scrolls = pages;
    stats.updatedAt = Date.now();

    if (earlyStopEnabled && tweets > 0) {
      const hasFresh = ids.some((id) => !known.has(id));
      if (!hasFresh) {
        knownPageStreak += 1;
        if (knownPageStreak >= STOP_AFTER_KNOWN_PAGES) {
          reason = "exhausted";
          break;
        }
      } else {
        knownPageStreak = 0;
      }
    }

    if (tweets === 0) {
      reason = pages === 1 ? "empty" : "exhausted";
      break;
    }
    if (!next || next === cursor || next === prevCursor) {
      reason = "exhausted";
      break;
    }
    prevCursor = cursor;
    cursor = next;
  }

  /** A stored cursor can point past the last item. */
  if (pages === 1 && tweetTotal === 0 && !resuming) {
    return { ok: false, reason: "fallback", detail: "empty_first_page" };
  }

  stats.phase = "done";
  const reachedEnd = reason === "exhausted" || reason === "empty";
  return {
    ok: true,
    entries: [],
    captures,
    reachedEnd,
    resumeCursor: reachedEnd ? undefined : (cursor ?? undefined),
    apiDebug: { pages, tweets: tweetTotal, reason, firstStatus },
  };
}
