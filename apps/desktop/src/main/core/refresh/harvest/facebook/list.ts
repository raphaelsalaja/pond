/// <reference lib="dom" />

import { HELD_HEADER } from "../../harvest-window/constants";
import type { CollectionsReply } from "../lib/collections-reply";
import type {
  ListEntry,
  ListHarvestArgs,
  ListHarvestResult,
} from "../list-types";
import { inPageFacebookNormalize } from "./normalize";
import type { SavedPage } from "./normalize";

declare global {
  var __pondHarvestAbort: boolean | undefined;
  var __pondHarvestCursor: string | null | undefined;
}

interface SavedWalkArgs extends ListHarvestArgs {
  maxPages: number;
  heldHeader: string;
}

/** The page's own request for its next saves, kept so the walk can send it again with a later cursor. */
interface SavedQuery {
  body: string;
  headers: Record<string, string>;
  reply: string;
}

type SavedFetch =
  | { kind: "page"; page: SavedPage }
  | {
      kind: "stopped";
      cause: "sign_in" | "checkpoint" | "refused" | "held";
      status: number;
    }
  | { kind: "rate_limited" }
  | { kind: "failed" };

export const FACEBOOK_LIST_URL = "https://www.facebook.com/saved/";

export function facebookCollectionUrl(id: string): string {
  return `${FACEBOOK_LIST_URL}?list_id=${encodeURIComponent(id)}`;
}

const MAX_PAGES = 60;

export function buildFacebookListExpression(args: ListHarvestArgs): string {
  const enriched: SavedWalkArgs = {
    ...args,
    maxPages: MAX_PAGES,
    heldHeader: HELD_HEADER,
  };
  return `(async () => {
    const norm = (${inPageFacebookNormalize.toString()})();
    const args = ${JSON.stringify(enriched)};
    try { return await (${inPageFacebookSaved.toString()})(args, norm); }
    catch (e) { return { ok: false, reason: 'timeout', error: String(e) }; }
  })()`;
}

export function buildFacebookCollectionsExpression(): string {
  return `(async () => {
    try { return await (${inPageFacebookCollections.toString()})(); }
    catch (e) { return { ok: false, reason: 'unknown', detail: String((e && e.message) || e).slice(0, 200) }; }
  })()`;
}

/**
 * Reads the saves inlined in the page, scrolls until the page asks for more, then replays that request
 * with each next cursor. Its query id changes with every Facebook deploy, so Pond never ships one.
 */
async function inPageFacebookSaved(
  args: SavedWalkArgs,
  norm: ReturnType<typeof inPageFacebookNormalize>,
): Promise<ListHarvestResult> {
  const CHECKPOINT = /^\/checkpoint/;
  const SIGNED_OUT = /^\/login/;
  const NOT_SIGNED_IN = 1_357_001;
  const RATE_LIMITED = 1_675_004;

  if (CHECKPOINT.test(location.pathname)) return turnedAway("checkpoint");
  if (SIGNED_OUT.test(location.pathname)) return turnedAway("sign_in");

  const known = new Set(args.knownIds);
  const earlyStop = args.earlyStop !== false && known.size > 0;
  const entries = new Map<string, ListEntry>();
  let fresh = 0;
  let knownStreak = 0;
  globalThis.__pondHarvestCursor = args.resumeCursor ?? null;

  function turnedAway(cause: "checkpoint" | "sign_in"): ListHarvestResult {
    const failure = { stage: "page_read" as const, cause };
    return cause === "checkpoint"
      ? { ok: false, reason: "auth_required", error: "checkpoint", failure }
      : { ok: false, reason: "auth_required", failure };
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  }

  function ingest(rows: Array<ListEntry>): void {
    let added = 0;
    let read = 0;
    for (const entry of rows) {
      if (entries.has(entry.sourceId)) continue;
      entries.set(entry.sourceId, entry);
      read += 1;
      if (!known.has(entry.sourceId)) added += 1;
    }
    fresh += added;
    if (added > 0) knownStreak = 0;
    else if (read > 0) knownStreak += 1;
    Object.assign(globalThis, {
      __pondHarvestPartial: [...entries.values()],
      __pondHarvestStats: { phase: "page", collected: entries.size, fresh },
    });
  }

  function caughtUp(): boolean {
    return earlyStop && knownStreak >= 2;
  }

  /** Never `complete`: a save Pond can't read, such as a Marketplace listing, must not look like one you removed. */
  function stopped(
    reachedEnd: boolean,
  ): Extract<ListHarvestResult, { ok: true }> {
    return {
      ok: true,
      entries: [...entries.values()],
      reachedEnd,
      seen: entries.size,
    };
  }

  function unfinished(cursor: string): ListHarvestResult {
    return { ...stopped(false), resumeCursor: cursor };
  }

  function cursorOf(query: SavedQuery): string | null {
    try {
      const variables: unknown = JSON.parse(
        new URLSearchParams(query.body).get("variables") ?? "",
      );
      if (!norm.isJson(variables) || !norm.isFields(variables)) return null;
      return norm.text(variables.cursor) || null;
    } catch {
      return null;
    }
  }

  /** Keeps the first request that pages through saves; every other request passes untouched. */
  function watchRequests() {
    let query: SavedQuery | null = null;
    const proto = XMLHttpRequest.prototype;
    // oxlint-disable-next-line typescript/unbound-method -- both are only called with the request they were called on
    const { send, setRequestHeader } = proto;
    const sent = new WeakMap<XMLHttpRequest, Record<string, string>>();
    proto.setRequestHeader = function keepHeader(name, value) {
      sent.set(this, { ...sent.get(this), [name]: value });
      setRequestHeader.call(this, name, value);
    };
    proto.send = function keepQuery(body) {
      const form = String(body ?? "");
      if (!query && form.includes("doc_id=") && form.includes("cursor")) {
        this.addEventListener("load", () => {
          if (query || !["", "text"].includes(this.responseType)) return;
          const seen: SavedQuery = {
            body: form,
            headers: sent.get(this) ?? {},
            reply: this.responseText,
          };
          const { count } = norm.savedPage(norm.parseReply(seen.reply));
          if (count > 0 && cursorOf(seen)) query = seen;
        });
      }
      send.call(this, body);
    };
    return {
      found: () => query,
      stop: () => {
        Object.assign(proto, { send, setRequestHeader });
      },
    };
  }

  /** Reads what the page shows when its inlined replies hold no saves Pond recognizes. */
  function readShown(): void {
    const page = norm.savedPage(norm.embedded(document));
    ingest(page.count > 0 ? page.entries : norm.renderedEntries(document));
  }

  async function waitForSaves(): Promise<void> {
    for (let attempt = 0; attempt < 24; attempt++) {
      if (norm.savedPage(norm.embedded(document)).count > 0) return;
      if (norm.renderedEntries(document).length > 0) return;
      await sleep(500);
    }
  }

  async function fetchPage(
    query: SavedQuery,
    cursor: string,
  ): Promise<SavedFetch> {
    const body = new URLSearchParams(query.body);
    const variables: unknown = JSON.parse(body.get("variables") ?? "{}");
    body.set(
      "variables",
      JSON.stringify(Object.assign({}, variables, { cursor })),
    );
    const res = await fetch("/api/graphql/", {
      method: "POST",
      credentials: "include",
      headers: query.headers,
      body: body.toString(),
    });
    const { status } = res;
    if (res.headers.has(args.heldHeader) && status === 401) {
      return { kind: "stopped", cause: "held", status };
    }
    const landed = new URL(res.url || "/", location.origin).pathname;
    if (CHECKPOINT.test(landed)) {
      return { kind: "stopped", cause: "checkpoint", status };
    }
    if (status === 401 || SIGNED_OUT.test(landed)) {
      return { kind: "stopped", cause: "sign_in", status };
    }
    if (status === 403) return { kind: "stopped", cause: "refused", status };
    if (status === 429) return { kind: "rate_limited" };
    if (!res.ok) return { kind: "failed" };
    const documents = norm.parseReply(await res.text());
    /** Facebook answers 200 for its own refusals and names them in the body. */
    for (const reply of documents) {
      if (!norm.isFields(reply)) continue;
      if (reply.error === NOT_SIGNED_IN) {
        return { kind: "stopped", cause: "sign_in", status };
      }
      const errors = Array.isArray(reply.errors) ? reply.errors : [];
      const limited = errors.some(
        (error) => norm.isFields(error) && error.code === RATE_LIMITED,
      );
      if (limited) return { kind: "rate_limited" };
    }
    const page = norm.savedPage(documents);
    return page.count > 0 || page.info
      ? { kind: "page", page }
      : { kind: "failed" };
  }

  /** Returns null when the first page can't be read, since a stored cursor can expire between runs. */
  async function replay(
    query: SavedQuery,
    from: string,
  ): Promise<ListHarvestResult | null> {
    let cursor = from;
    for (let page = 0; page < args.maxPages; page++) {
      globalThis.__pondHarvestCursor = cursor;
      if (globalThis.__pondHarvestAbort) return unfinished(cursor);
      const fetched = await fetchPage(query, cursor);
      if (fetched.kind === "stopped") {
        const { cause, status } = fetched;
        const failure = { stage: "list_request" as const, cause, status };
        if (cause === "refused") return { ...unfinished(cursor), failure };
        return cause === "checkpoint"
          ? { ok: false, reason: "auth_required", error: "checkpoint", failure }
          : { ok: false, reason: "auth_required", failure };
      }
      if (fetched.kind === "rate_limited" && page === 0) {
        return { ok: false, reason: "rate_limited" };
      }
      if (fetched.kind !== "page") {
        return page === 0 ? null : unfinished(cursor);
      }
      ingest(fetched.page.entries);
      if (caughtUp()) return stopped(true);
      const next = fetched.page.info;
      if (!next?.hasNext || !next.endCursor) return stopped(true);
      if (next.endCursor === cursor) return stopped(false);
      cursor = next.endCursor;
    }
    return unfinished(cursor);
  }

  const requests = watchRequests();
  let query: SavedQuery | null = null;
  try {
    await waitForSaves();
    if (CHECKPOINT.test(location.pathname)) return turnedAway("checkpoint");
    readShown();
    /** Each scroll gives the page time to ask for more; a short list never does. */
    let still = 0;
    let height = document.documentElement.scrollHeight;
    for (let step = 0; step < 30 && still < 5; step++) {
      if (globalThis.__pondHarvestAbort) return stopped(false);
      window.scrollTo({
        top: document.documentElement.scrollHeight,
        behavior: "instant",
      });
      await sleep(1200);
      query = requests.found();
      if (query) break;
      readShown();
      const now = document.documentElement.scrollHeight;
      still = now === height ? still + 1 : 0;
      height = now;
    }
  } finally {
    requests.stop();
  }
  if (!query) return stopped(true);

  const first = norm.savedPage(norm.parseReply(query.reply));
  ingest(first.entries);
  if (args.resumeCursor) {
    const resumed = await replay(query, args.resumeCursor);
    if (resumed) return resumed;
  }
  if (caughtUp()) return stopped(true);
  const next = first.info;
  if (!next?.hasNext || !next.endCursor) return stopped(true);
  return (await replay(query, next.endCursor)) ?? unfinished(next.endCursor);
}

/** Your collections are links beside the saved list, each to `/saved/?list_id=…`. */
async function inPageFacebookCollections(): Promise<CollectionsReply> {
  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    });
  const read = () => {
    const names = new Map<string, string>();
    for (const a of Array.from(
      document.querySelectorAll("a[href*='list_id=']"),
    )) {
      const url = new URL(a.getAttribute("href") ?? "", location.origin);
      const id = url.searchParams.get("list_id") ?? "";
      if (!url.pathname.startsWith("/saved") || !/^\d+$/.test(id)) continue;
      /** A link also holds who can see the collection, so its first text is the name. */
      const name = Array.from(a.querySelectorAll("*"))
        .filter((el) => el.childElementCount === 0)
        .map((el) => el.textContent?.trim() ?? "")
        .find((line) => line.length > 0);
      if (!names.get(id)) names.set(id, name ?? a.textContent?.trim() ?? "");
    }
    return names;
  };
  let names = read();
  let settled = 0;
  for (let attempt = 0; attempt < 24 && settled < 3; attempt++) {
    if (/^\/checkpoint/.test(location.pathname)) {
      return { ok: false, reason: "checkpoint" };
    }
    if (/^\/login/.test(location.pathname)) {
      return { ok: false, reason: "auth_required" };
    }
    await sleep(500);
    const next = read();
    settled = next.size > 0 && next.size === names.size ? settled + 1 : 0;
    names = next;
  }
  return {
    ok: true,
    collections: [...names].map(([id, name]) => ({ id, name, count: null })),
  };
}
