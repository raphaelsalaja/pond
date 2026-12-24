import type { SavedPostsPageResult } from "@pond/schema/saved-posts";
import { at, asText, isRecord, parseJsonValue } from "./json";
import type { JsonValue } from "./json";

const SAVED_QUERY = "SEARCH_MY_ITEMS_SAVED_POSTS";
const TURNED_AWAY =
  /^\/(?:checkpoint|challenge|authwall|login|uas\/login|signup)/;
const DISCOVER_TRIES = 20;
const DISCOVER_DELAY_MS = 500;
/** LinkedIn restricts accounts that page quickly. */
const PAGE_DELAY_MS = 2500;
const MAX_PAGES = 100;

export type SavedPostsStop =
  | "end"
  | "partial"
  | "no_list"
  | "refused"
  | "rate_limited"
  | "failed";

export interface SavedPostsPageInput {
  handle: string | null;
  start: number;
  /** Posts added before this page, for the progress the background shows. */
  added: number;
  reply: JsonValue;
}

/** What the walk needs from the page, so a test can stand in for LinkedIn. */
export interface SavedPostsPageDeps {
  document: Document;
  origin: string;
  resources: () => Array<string>;
  fetch: (url: string, init: RequestInit) => Promise<Response>;
  sleep: (ms: number) => Promise<void>;
  /** Hands a page to Pond; null when Pond couldn't take it, which the background has already said. */
  send: (page: SavedPostsPageInput) => Promise<SavedPostsPageResult | null>;
}

export function isSavedPostsUrl(url: string | undefined): boolean {
  if (!url) return false;
  try {
    const { hostname, pathname } = new URL(url);
    return (
      hostname === "www.linkedin.com" &&
      /^\/my-items\/saved-posts(?:\/|$)/.test(pathname)
    );
  } catch {
    return false;
  }
}

/** The request the page itself sent, or inlined in a `<code>` datalet; its query id changes with each LinkedIn deploy. */
function findSavedQuery(deps: SavedPostsPageDeps): string | null {
  const urls = deps.resources();
  for (const code of deps.document.querySelectorAll("code")) {
    const match = /"request":"([^"]+)"/.exec(code.textContent ?? "");
    if (match?.[1]) urls.push(match[1].replaceAll(/\\u0026|&amp;/g, "&"));
  }
  const found = urls.find(
    (url) => url.includes("/voyager/api/graphql") && url.includes(SAVED_QUERY),
  );
  if (!found) return null;
  const query = new URL(found, deps.origin);
  return query.origin === deps.origin ? query.toString() : null;
}

function atStart(query: string, start: number): string {
  const offset = /start(:|%3A)\d+/i;
  return offset.test(query)
    ? query.replace(offset, (_, sep: string) => `start${sep}${start}`)
    : query.replace("variables=(", `variables=(start:${start},`);
}

function request(deps: SavedPostsPageDeps, url: string): Promise<Response> {
  /** Voyager rejects requests whose `csrf-token` doesn't echo the JSESSIONID cookie minus its quotes. */
  const csrf = /(?:^|;\s*)JSESSIONID="?([^";]+)/.exec(deps.document.cookie);
  return deps.fetch(url, {
    credentials: "include",
    headers: {
      accept: "application/vnd.linkedin.normalized+json+2.1",
      "csrf-token": csrf?.[1] ?? "",
      "x-restli-protocol-version": "2.0.0",
    },
  });
}

async function readHandle(deps: SavedPostsPageDeps): Promise<string | null> {
  try {
    const res = await request(deps, `${deps.origin}/voyager/api/me`);
    if (!res.ok) return null;
    const body = parseJsonValue(await res.text()) ?? undefined;
    const included = at(body, "included");
    for (const entity of Array.isArray(included) ? included : []) {
      const handle = asText(at(entity, "publicIdentifier"));
      if (handle) return handle;
    }
    return asText(at(body, "miniProfile", "publicIdentifier")) ?? null;
  } catch {
    return null;
  }
}

async function readPage(
  deps: SavedPostsPageDeps,
  url: string,
): Promise<{ reply: JsonValue } | { stop: SavedPostsStop }> {
  try {
    const res = await request(deps, url);
    if (res.status === 429) return { stop: "rate_limited" };
    const landed = new URL(res.url || url, deps.origin).pathname;
    /** LinkedIn answers 999 when it flags the session as automated. */
    if ([401, 403, 999].includes(res.status) || TURNED_AWAY.test(landed)) {
      return { stop: "refused" };
    }
    if (!res.ok) return { stop: "failed" };
    const reply = parseJsonValue(await res.text());
    return isRecord(reply) ? { reply } : { stop: "failed" };
  } catch {
    return { stop: "failed" };
  }
}

/**
 * Reads your saved posts through the page you have open and hands each page to Pond as it arrives,
 * so closing the tab keeps what was read. Returns null when Pond stopped the walk.
 */
export async function walkSavedPosts(
  deps: SavedPostsPageDeps,
): Promise<{ added: number; stop: SavedPostsStop } | null> {
  let query = findSavedQuery(deps);
  for (let tries = 1; !query && tries < DISCOVER_TRIES; tries++) {
    await deps.sleep(DISCOVER_DELAY_MS);
    query = findSavedQuery(deps);
  }
  if (!query) return { added: 0, stop: "no_list" };

  const handle = await readHandle(deps);
  let start = 0;
  let added = 0;
  let knownPages = 0;
  for (let page = 0; page < MAX_PAGES; page++) {
    if (page > 0) await deps.sleep(PAGE_DELAY_MS + Math.random() * 1500);
    const read = await readPage(deps, atStart(query, start));
    if ("stop" in read) return { added, stop: read.stop };
    const taken = await deps.send({ handle, start, added, reply: read.reply });
    if (!taken?.ok) return null;
    added += taken.added;
    if (taken.next === null) {
      const empty = start === 0 && taken.count === 0;
      return { added, stop: empty ? "no_list" : "end" };
    }
    knownPages = taken.known ? knownPages + 1 : 0;
    if (knownPages >= 2) return { added, stop: "end" };
    start = taken.next;
  }
  return { added, stop: "partial" };
}
