import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import type { ConnectedAccount, ListKind, Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app, BrowserWindow, session } from "electron";
import log from "electron-log/main.js";
import { JSDOM } from "jsdom";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { z } from "zod";
import { stopSync, syncAccount } from ".";
import { closeDb, getDb, getGlobalDb } from "../../db";
import { startSyncEvent } from "../../lib/wide-event";
import { invalidatePaths, resolvePaths } from "../../paths";
import {
  markAtRisk,
  pauseAll,
  pauseSource,
  report,
  resumeAll,
  resumeSource,
  setSourceCooldown,
  sourcePausedUntil,
} from "../pipeline/rate-governor";
import { governed, unpaced } from "../pipeline/request-pace";
import {
  liftSourceAuthStop,
  stopSourceForSignIn,
  withSourceTaskLease,
} from "../pipeline/source-admission";
import { claimDueTasks } from "../pipeline/task-queue";
import { invalidatePrefs, setPrefs } from "../prefs";
import {
  harvestInstagramLikedList,
  harvestSourceCollections,
  harvestSourceList,
  harvestThreadsList,
  harvestTwitterBookmarks,
  listSourceCollections,
  probeUserHandle,
} from "../refresh/harvest-window";
import { disposeHiddenWindow } from "../refresh/harvest-window/pool";
import {
  clusterReply,
  renderedResult,
  SAVED_QUERY,
  savedPost,
} from "../refresh/harvest/linkedin/fixture";
import { latestPinterestPins } from "../refresh/harvest/pinterest/resource";
import { harvestSubstackSubscriptions } from "../refresh/harvest/substack/api";
import { listArenaWatch } from "../watch/arena";
import { listPinterestWatch } from "../watch/pinterest-rss";
import { ensureAccountHandle } from "./account-key";
import { createAccount, getAccountSync, patchAccountSync } from "./accounts";
import { planContinuation } from "./continuation";
import { continueListWalks } from "./continue-walks";
import { LIST_HARVEST_SOURCES, syncListSource } from "./run-list";
import {
  cancelAllSyncs,
  cancelSourceSyncs,
  inFlight,
  subscribeToSyncStatus,
} from "./sync-status";
import type { SyncStatusUpdate } from "./sync-status";

/** Each test signs in to its own partition, so a walk that outlives its test can only reach that test's network. */
let partition = "persist:pond-test-0";
/** Every list keeps offering another page, so the network fails after this many requests unless a test says otherwise. */
const ANSWERED_REQUESTS = 5;

/** Reads straight from the Source's API, so a whole list walk runs here. */
const DIRECT_SOURCES = [
  "arena",
  "behance",
  "bluesky",
  "cosmos",
  "reddit",
  "savee",
  "substack",
  "tumblr",
  "vimeo",
] as const satisfies ReadonlyArray<Source>;

const LISTS = [...LIST_HARVEST_SOURCES].map((next) => ({
  next,
  atLeast: DIRECT_SOURCES.some((direct) => direct === next) ? 2 : 1,
}));

/** One reply that satisfies every Source; each reads only the fields it knows. */
const REPLY = {
  accessToken: "token",
  jwt: "token",
  id: 42,
  handle: "reader",
  subscriptions: [{ publication: { id: 7, subdomain: "lenny" } }],
  posts: [],
  user: { link: "https://vimeo.com/reader" },
  service: [{ id: "#atproto_pds", serviceEndpoint: "https://pds.test" }],
  records: [
    {
      uri: "at://did:plc:reader/app.bsky.feed.like/1",
      value: { subject: { uri: "at://did:plc:a/app.bsky.feed.post/1" } },
    },
  ],
  cursor: "next",
  response: { user: { name: "reader", blogs: [] }, likedPosts: [] },
  resource_response: { data: [{ id: "1", name: "Art", url: "/reader/art/" }] },
  data: {
    me: { id: 1, username: "reader" },
    allElementsV2: { items: [{ id: 1 }], meta: { nextPageCursor: "next" } },
    userClusters: { items: [{ id: 1, name: "Art", slug: "art" }] },
    clusterConnections: { items: [{ element: { id: 1 } }] },
    auth: { user: { _id: "1", username: "reader" } },
    userByUsername: { items: { items: [] } },
    viewer: { username: "reader" },
    user: {
      appreciatedProjects: {
        edges: [],
        pageInfo: { endCursor: "next", hasNextPage: true },
      },
    },
    children: [{ kind: "t3", data: { id: "a", permalink: "/comments/a/" } }],
    after: "next",
  },
};

const HTML = `<li id="clip_1"></li>
<script id="___INITIAL_STATE___">{"apiFetchStore":{"API_TOKEN":"token"}}</script>`;

const IN_PAGE = { knownIds: [], accountKey: "reader" };
const opts = () => ({ partition });

interface InPageWalk {
  name: string;
  source: Source;
  read: () => Promise<{ ok: boolean }>;
  /** What the site's own scripts leave on the page. */
  globals?: object;
  html?: string;
  /** The nth reply, which always offers another page. */
  reply: (n: number) => object | string;
  /** The HTTP status the site answers with, when it isn't 200. */
  status?: (url: string) => number;
  /** Where the site sends the page instead of the one Pond asked for. */
  landed?: string;
}

const bloks = (n: number) =>
  String.raw`(a, \"12345678_1\", \"LikeCode${n}\", \"feed\", (b, 1)) com.instagram.privacy.activity_center.liked_next \"cursorcursorcursor${n}00\", \"1234567\", \"1234567\"))`;

const stars = (n: number) =>
  `<div id="user-starred-repos"><h3><a href="/octo/repo${n}"></a></h3>
  <div class="paginate-container"><a href="/reader?tab=stars&after=${n}"></a></div></div>`;

/** Walks whose script fetches list pages itself, inside a harvest window. */
const IN_PAGE_WALKS: Array<InPageWalk> = [
  {
    name: "Twitter bookmarks",
    source: "twitter",
    read: () => harvestTwitterBookmarks({ knownIds: [] }, opts()),
    globals: { __pondBookmarksRequest: { url: "/graphql/a/Bookmarks" } },
    reply: (n) => ({
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  { entryId: `tweet-${n}` },
                  { entryId: "cursor-bottom", content: { value: `c${n}` } },
                ],
              },
            ],
          },
        },
      },
    }),
  },
  {
    name: "Threads saved",
    source: "threads",
    read: () => harvestThreadsList("saved", { knownIds: [] }, opts()),
    globals: {
      /** Threads only asks for a second page once you scroll. */
      scrollBy(this: typeof globalThis) {
        const request = { url: "/graphql/query", body: "variables={}" };
        Object.assign(this, { __pondThreadsSavedRequest: request });
      },
    },
    reply: (n) => ({
      edges: [{ node: { code: `code${n}`, user: {} } }],
      page_info: { has_next_page: true, end_cursor: `c${n}` },
    }),
  },
  {
    name: "Instagram saved",
    source: "instagram",
    read: () => harvestSourceList("instagram", IN_PAGE, opts()),
    reply: (n) => ({
      items: [{ media: { code: `code${n}`, media_type: 1 } }],
      more_available: true,
      next_max_id: `c${n}`,
    }),
  },
  {
    name: "Instagram likes",
    source: "instagram",
    read: () => harvestInstagramLikedList({ knownIds: [] }, opts()),
    globals: {
      __pondIgBloksCaptures: [bloks(0)],
      __pondIgLikesRequest: {
        url: "/async/wbloks/fetch/",
        body: "params=%7B%7D",
        headers: {},
      },
    },
    reply: bloks,
  },
  {
    name: "Instagram collections",
    source: "instagram",
    read: () => listSourceCollections("instagram", opts()),
    reply: (n) => ({
      items: [{ collection_id: n, collection_name: "Art" }],
      more_available: true,
      next_max_id: `c${n}`,
    }),
  },
  {
    name: "a TikTok collection",
    source: "tiktok",
    read: () =>
      harvestSourceList("tiktok", { ...IN_PAGE, collectionId: "1" }, opts()),
    reply: (n) => ({
      statusCode: 0,
      itemList: [{ id: `${n}`, author: { uniqueId: "maker" } }],
      hasMore: true,
      cursor: n,
    }),
  },
  {
    name: "TikTok collections",
    source: "tiktok",
    read: () =>
      listSourceCollections("tiktok", { ...opts(), accountKey: "reader" }),
    html: `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__">{"__DEFAULT_SCOPE__":{"webapp.app-context":{"user":{"secUid":"abcdefgh"}}}}</script>`,
    reply: (n) => ({
      collectionList: [{ collectionId: n, name: "Art" }],
      hasMore: true,
      cursor: n,
    }),
  },
  {
    name: "LinkedIn saved posts",
    source: "linkedin",
    read: () => harvestSourceList("linkedin", IN_PAGE, opts()),
    html: `<code>{"request":"${SAVED_QUERY}"}</code>`,
    reply: (n) =>
      clusterReply([savedPost(`721234567890123456${n}`)], {
        start: n,
        count: 1,
      }),
  },
  {
    name: "GitHub stars",
    source: "github",
    read: () => harvestSourceList("github", IN_PAGE, opts()),
    html: stars(0),
    reply: stars,
  },
  {
    name: "Dribbble likes",
    source: "dribbble",
    read: () => harvestSourceList("dribbble", IN_PAGE, opts()),
    reply: (n) =>
      Array.from(
        { length: 24 },
        (_, i) =>
          `<li class="js-thumbnail" data-thumbnail-id="${n * 100 + i}"></li>`,
      ).join(""),
  },
  {
    name: "Unsplash bookmarks",
    source: "unsplash",
    read: () => harvestSourceList("unsplash", IN_PAGE, opts()),
    reply: () => ({ total: 1000, results: [null] }),
  },
  {
    name: "the Marked library",
    source: "marked",
    read: () => harvestSourceList("marked", IN_PAGE, opts()),
    reply: () => ({ data: [] }),
  },
];

const readingDisk = () =>
  process.getActiveResourcesInfo().some((name) => name.startsWith("FSReq"));

/** Lets the run go as far as it can, including any real file work, which the fake clock doesn't cover. */
async function turn(): Promise<void> {
  do {
    await new Promise<void>((resolve) => {
      setImmediate(() => setImmediate(resolve));
    });
  } while (readingDisk());
}

/** Goes up when a test starts and when it ends, so work left over from a test that timed out can tell. */
let phase = 0;

/**
 * Moves the clock only between turns, so a watchdog can't fire while a run waits for the disk. A test that timed out
 * stops here for good; otherwise it would start another run in the middle of the next test.
 */
async function drive<T>(work: Promise<T>): Promise<T> {
  const started = phase;
  let running = true;
  const done = work.finally(() => {
    running = false;
  });
  while (running) {
    await turn();
    if (phase !== started) return new Promise<never>(() => {});
    await vi.advanceTimersByTimeAsync(500);
  }
  return done;
}

/** Time in which nothing runs. */
function pass(ms: number): void {
  vi.setSystemTime(Date.now() + ms);
}

async function until(done: () => boolean): Promise<void> {
  while (!done()) await turn();
}

const savedCount = async () =>
  (await getDb()).$raw
    .prepare("SELECT COUNT(*) FROM saves WHERE deleted_at IS NULL")
    .pluck()
    .get();

/** Fetches that found something to queue. */
const queued = async () =>
  (await getDb()).$raw
    .prepare("SELECT COUNT(*) FROM queue_generations")
    .pluck()
    .get();

const posts = (count: number, from = 0) =>
  Array.from({ length: count }, (_, n) => `${1_000_000 + from + n}`);

/** Fails the second stored group, as if Pond had quit after the first. The trigger goes with the connection. */
const quitAfterFirstGroup = async () =>
  (await getDb()).$raw.exec(
    `CREATE TEMP TRIGGER quit BEFORE INSERT ON main.saves
    WHEN EXISTS (SELECT 1 FROM main.sync_actions)
    BEGIN SELECT RAISE(ABORT, 'Pond quit'); END`,
  );

/** Saves an earlier fetch finished. */
async function seedSaves(
  { id, source }: ConnectedAccount,
  sourceIds: ReadonlyArray<string>,
  savedAt = 1000,
  listKind: ListKind = "saved",
): Promise<void> {
  (await getDb()).$raw
    .prepare(
      `INSERT INTO saves (id, source, source_id, url, account_id, status, list_kinds, saved_at)
      SELECT 'save-' || value, ?, value, 'https://example.com/' || value, ?, 'complete', json_array(?), ?
      FROM json_each(?)`,
    )
    .run(source, id, listKind, savedAt, JSON.stringify(sourceIds));
}

/** The minute tick, then whatever fetch it started. */
async function tick(isOnline = () => true): Promise<void> {
  await drive(
    (async () => {
      await continueListWalks(isOnline);
      for (let n = 0; n < 20; n += 1) await turn();
      await until(() => inFlight.size === 0);
    })(),
  );
}

const sqliteAvailable = (() => {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
})();

describe.skipIf(!sqliteAvailable)("list sync requests", () => {
  let directory = "";
  let source: Source = "web";
  let sent: Array<string> = [];
  let ungoverned: Array<string> = [];
  let answered = ANSWERED_REQUESTS;
  /** The computer's connection dropped, so nothing reaches a Source. */
  let dropped = false;
  /** Addresses that never answer while the rest of the site does. */
  let unreachable: RegExp | null = null;
  let refusal = 500;
  let permits: Database.Statement | undefined;

  /** The governor remembers a day of requests, so each of these tests starts on a later one. */
  function stepClock(): void {
    vi.setTimerTickMode("manual");
    pass(tests * 48 * 3_600_000);
  }

  /** The test that's running; a walk left over from an earlier one can't reach its network. */
  let current = { live: false };
  let tests = 0;
  const jars = new Map<string, object>();

  /** The network as the running test sees it. */
  function sender(): (url: string) => Response {
    const mine = current;
    return (url) => {
      if (!mine.live) throw new Error(`${url} was sent after its test ended`);
      return send(url);
    };
  }

  function send(url: string): Response {
    sent.push(url);
    if (sent.length > Number(permits?.get(source))) ungoverned.push(url);
    if (dropped || unreachable?.test(url)) {
      throw new TypeError("Failed to fetch");
    }
    if (sent.length > answered) {
      return new Response("", { status: refusal });
    }
    const { hostname, pathname } = new URL(url);
    const html =
      url === "https://www.tumblr.com/" ||
      (hostname === "vimeo.com" && pathname !== "/_next/viewer");
    return new Response(html ? HTML : JSON.stringify(REPLY));
  }

  let page: (url: string) => Promise<Response>;

  let site: InPageWalk | null = null;
  let cookies: Array<{ name: string; value: string; domain: string }> = [];

  /** Opens the page an in-page walk runs on. Its own `fetch` counts against the permits too. */
  function openSite(
    url: string,
    { html, globals, reply, status }: InPageWalk,
    send: (url: string) => Response,
  ): JSDOM {
    const dom = new JSDOM(`<main></main>${html ?? ""}`, {
      url,
      runScripts: "outside-only",
    });
    Object.defineProperty(dom.window, "performance", {
      value: { getEntriesByType: () => [] },
    });
    Object.assign(dom.window, {
      Response,
      scrollBy: () => {},
      scrollTo: () => {},
      /** The page shares the jumping clock, so its own waits cost nothing. */
      Date,
      setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      fetch: async (path: string) => {
        const sentOk = send(new URL(path, url).toString());
        if (!sentOk.ok) return sentOk;
        const body = reply(sent.length);
        return new Response(
          Object(body) === body ? JSON.stringify(body) : String(body),
          { status: status?.(path) ?? 200 },
        );
      },
      ...globals,
    });
    return dom;
  }

  /** bsky.app answers its Saved tab and an in-page walk's site opens; any other page fails to load. */
  class Page extends EventEmitter {
    dom: JSDOM | null = null;
    send = sender();
    getURL(): string {
      return this.dom?.window.location.href ?? "";
    }
    setWindowOpenHandler(): void {}
    setAudioMuted(): void {}
    async loadURL(url: string): Promise<void> {
      if (url === "about:blank") return;
      this.send(url);
      if (site) this.dom = openSite(site.landed ?? url, site, this.send);
      else if (!url.startsWith("https://bsky.app")) throw new Error("offline");
      this.emit("did-finish-load");
    }
    async executeJavaScript(expression: string) {
      // SAFETY: the expressions are Pond's own in-page scripts, run on a fixture page.
      if (this.dom) return this.dom.window.eval(expression);
      if (!expression.includes("getBookmarks")) {
        return { did: "did:plc:reader", handle: "reader", exp: 9e12 };
      }
      const { status } = this.send("https://bsky.app/getBookmarks");
      return { status, body: { bookmarks: [], cursor: "next" } };
    }
  }

  async function track(next: Source): Promise<void> {
    source = next;
    const { $raw } = await getDb();
    permits = $raw
      .prepare("SELECT COUNT(*) FROM source_request_ledger WHERE source = ?")
      .pluck();
  }

  beforeAll(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-governed-lists-"));
    app.setPath("userData", directory);
    invalidatePrefs();
  });

  beforeEach(() => {
    invalidatePaths();
    resolvePaths(mkdtempSync(join(directory, "library-")));
    phase += 1;
    current = { live: true };
    partition = `persist:pond-test-${++tests}`;
    const network = sender();
    page = async (url: string) => network(url);
    sent = [];
    ungoverned = [];
    answered = ANSWERED_REQUESTS;
    dropped = false;
    unreachable = null;
    refusal = 500;
    cookies = [];
    site = null;
    const jar = {
      fetch: page,
      setUserAgent: () => {},
      cookies: { get: async () => cookies, set: async () => {} },
      webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {} },
    };
    jars.set(partition, jar);
    /** Partitions this file didn't name, like an Account's own, belong to the running test. */
    Object.assign(session, {
      fromPartition: (name: string) => jars.get(name) ?? jar,
    });
    Object.defineProperties(BrowserWindow.prototype, {
      webContents: { configurable: true, get: pageOf },
      on: { configurable: true, value: () => {} },
      isDestroyed: { configurable: true, value: () => site === null },
      loadURL: { configurable: true, value: async () => {} },
      destroy: { configurable: true, value: () => {} },
    });
    /** The governor waits seconds between requests, so the clock jumps to each timer. */
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setTimerTickMode("nextTimerAsync");
  });

  /** A window keeps the page it opened with, so a leftover walk still talks to its own test's network. */
  const pages = new WeakMap<BrowserWindow, Page>();
  function pageOf(this: BrowserWindow): Page {
    const page = pages.get(this) ?? new Page();
    pages.set(this, page);
    return page;
  }

  afterEach(() => {
    current.live = false;
    disposeHiddenWindow();
    vi.useRealTimers();
    closeDb();
  });

  /** The global database stays open for the whole file, and Windows can't delete an open file. */
  afterAll(async () => {
    (await getGlobalDb()).$raw.close();
    invalidatePaths();
    invalidatePrefs();
    rmSync(directory, { recursive: true, force: true });
  });

  it.each(LISTS)("$next reads its list", async ({ next, atLeast }) => {
    await track(next);
    await harvestSourceList(
      next,
      {
        knownIds: [],
        accountKey: next === "bluesky" ? "did:plc:reader" : "reader",
      },
      opts(),
    );
    expect(ungoverned).toEqual([]);
    expect(sent.length).toBeGreaterThanOrEqual(atLeast);
  });

  it.each([...LIST_HARVEST_SOURCES])("%s finds its handle", async (next) => {
    await track(next);
    await ensureAccountHandle({
      id: "account",
      source: next,
      handle: null,
      label: null,
      identityKey: null,
      addedAt: "2026-01-01T00:00:00.000Z",
      sync: DEFAULT_SOURCE_SYNC_PREFS,
    });
    expect(ungoverned).toEqual([]);
  });

  it.each<[string, Source, () => Promise<{ ok: boolean }>]>([
    [
      "Substack subscriptions",
      "substack",
      () =>
        harvestSubstackSubscriptions(
          { since: "2026-01-01T00:00:00.000Z", limit: 1 },
          partition,
        ),
    ],
    [
      "Cosmos collections",
      "cosmos",
      () =>
        harvestSourceCollections(
          "cosmos",
          [{ id: "1", name: "Art" }],
          { knownIds: [] },
          opts(),
        ),
    ],
    [
      "Pinterest boards",
      "pinterest",
      () =>
        harvestSourceCollections(
          "pinterest",
          [{ id: "1", name: "Art" }],
          { knownIds: [] },
          opts(),
        ),
    ],
    [
      "an Are.na Watch",
      "arena",
      () => listArenaWatch("reader", undefined, undefined, page),
    ],
    [
      "a Pinterest Watch",
      "pinterest",
      () => listPinterestWatch("reader", undefined, undefined, page),
    ],
    [
      "a private Pinterest board",
      "pinterest",
      () =>
        latestPinterestPins(
          partition,
          "reader/art",
          new AbortController().signal,
        ),
    ],
  ])("%s", async (_name, next, read) => {
    await track(next);
    await read();
    expect(ungoverned).toEqual([]);
    expect(sent.length).toBeGreaterThan(0);
  });

  it.each(IN_PAGE_WALKS)("$name waits for every page", async (walk) => {
    await track(walk.source);
    site = walk;
    await walk.read();
    expect(ungoverned).toEqual([]);
    expect(sent.length).toBeGreaterThanOrEqual(3);
  });

  it("tells Pond's own sign-in stop from LinkedIn's answer", async () => {
    await track("linkedin");
    site = {
      name: "LinkedIn saved posts",
      source: "linkedin",
      read: async () => ({ ok: true }),
      html: `<code>{"request":"${SAVED_QUERY}"}</code>`,
      reply: () => {
        void stopSourceForSignIn("linkedin");
        return clusterReply([savedPost("7212345678901234561")], {
          start: 0,
          count: 1,
        });
      },
    };
    const result = await harvestSourceList("linkedin", IN_PAGE, opts());
    expect(result).toMatchObject({
      reason: "auth_required",
      failure: { stage: "list_request", cause: "held", status: 401 },
    });
  });

  /** Answers the account check, then turns the saved-posts list away. */
  async function fetchAfterCheck(
    turnAway: Pick<InPageWalk, "landed"> & { status?: number; shown?: string },
  ) {
    await track("linkedin");
    const warned = vi.spyOn(log, "warn");
    const statuses: Array<SyncStatusUpdate> = [];
    const unsubscribe = subscribeToSyncStatus((next) => statuses.push(next));
    const walk: InPageWalk = {
      name: "LinkedIn saved posts",
      source: "linkedin",
      read: async () => ({ ok: true }),
      html: `<code>{"request":"${SAVED_QUERY}"}</code>${turnAway.shown ?? ""}`,
      reply: () => ({ included: [{ publicIdentifier: "janedoe" }] }),
      status: (url) =>
        url.endsWith("/voyager/api/me") ? 200 : (turnAway.status ?? 200),
    };
    site = walk;
    const handle = await probeUserHandle("linkedin", partition, unpaced);
    expect(handle).toBe("janedoe");
    const account = await createAccount({ source: "linkedin", handle });
    site = { ...walk, landed: turnAway.landed };
    const ev = startSyncEvent({ source: "linkedin", accountId: account.id });
    await syncListSource(account, new AbortController().signal, ev);
    unsubscribe();
    const line = warned.mock.calls
      .map((call) => call.join(" "))
      .find((text) => text.includes("turned away"));
    return {
      line,
      ev,
      status: statuses.at(-1),
      lastError: (await getAccountSync(account.id)).lastError,
    };
  }

  describe("a LinkedIn fetch after its account check passed", () => {
    const LI_AT = { name: "li_at", value: "s3cret", domain: ".linkedin.com" };

    it("names a refused list and keeps the sign-in out of it", async () => {
      cookies = [LI_AT];
      const { line, ev, status, lastError } = await fetchAfterCheck({
        status: 403,
      });
      expect(line).toBe(
        "[pond sync:linkedin] list turned away: stage=list_request cause=refused status=403 sign-in-cookie=held",
      );
      const note =
        "LinkedIn refused the list (403). Signing in again may not help.";
      expect(status).toMatchObject({ state: "error", lastError: note });
      expect(lastError).toBe(note);
      expect(ev).toMatchObject({ outcome: "error", error: { message: note } });
    });

    it("imports the posts the page shows when LinkedIn refuses the list", async () => {
      cookies = [LI_AT];
      const { line, ev, status, lastError } = await fetchAfterCheck({
        status: 403,
        shown: renderedResult("7212345678901234561"),
      });
      expect(line).toBe(
        "[pond sync:linkedin] list turned away: stage=list_request cause=refused status=403 sign-in-cookie=held",
      );
      expect(ev).toMatchObject({
        harvest: { seen: 1, fresh: 1 },
        enqueue: { succeeded: 1, failed: 0 },
      });
      expect(status).toMatchObject({
        state: "done",
        message:
          "Queued 1 item. More remain for the next sync. LinkedIn refused the rest of the list, so older posts may be missing.",
      });
      expect(lastError).toBeNull();
    });

    it("asks for a sign-in when the page lands on one", async () => {
      const { line, ev, status, lastError } = await fetchAfterCheck({
        landed: "https://www.linkedin.com/uas/login?session_redirect=A",
      });
      expect(line).toBe(
        "[pond sync:linkedin] list turned away: stage=page_load cause=sign_in status=none sign-in-cookie=missing",
      );
      expect(status).toMatchObject({ state: "auth_required" });
      expect(lastError).toBe("auth_required");
      expect(ev.outcome).toBe("auth_required");
    });

    it("asks you to confirm the account at a checkpoint", async () => {
      cookies = [LI_AT];
      const { line, status } = await fetchAfterCheck({
        landed: "https://www.linkedin.com/checkpoint/challenge/A",
      });
      expect(line).toBe(
        "[pond sync:linkedin] list turned away: stage=page_load cause=checkpoint status=none sign-in-cookie=held",
      );
      expect(status).toMatchObject({
        state: "error",
        lastError: "Confirm your account on LinkedIn, then sign in again here.",
      });
    });
  });

  /** GitHub's stars page, with a cooldown after every request. */
  async function readStars(cooldownMs: number) {
    await track("github");
    site = {
      name: "GitHub stars",
      source: "github",
      read: async () => ({ ok: true }),
      html: stars(0),
      reply: (n) => {
        setSourceCooldown("github", cooldownMs);
        return stars(n);
      },
    };
    return harvestSourceList("github", IN_PAGE, opts());
  }

  it("doesn't time a page out while it waits its turn", async () => {
    const startedAt = Date.now();
    const result = await readStars(80_000);
    expect(Date.now() - startedAt).toBeGreaterThan(300_000);
    expect(result.ok && result.entries).toHaveLength(ANSWERED_REQUESTS);
  });

  it("keeps what a page read when its turn doesn't come", async () => {
    const result = await readStars(3_600_000);
    expect(result).toMatchObject({
      ok: true,
      reachedEnd: false,
      resumeCursor: "2",
    });
    expect(sent).toHaveLength(2);
  });

  const collectionReads = () =>
    sent.filter((url) => url.includes("/collection/"));

  it("saves the picked collections it read and continues the rest next sync", async () => {
    await track("instagram");
    const { $raw } = await getDb();
    const saved = () =>
      $raw.prepare("SELECT source_id FROM saves ORDER BY source_id").pluck();
    const collections = ["11", "22"].map((id) => ({ id, name: id }));
    const account = await createAccount({
      source: "instagram",
      identityKey: "42",
      sync: {
        ...DEFAULT_SOURCE_SYNC_PREFS,
        importScope: { listKinds: ["saved"], collections },
      },
    });
    let blocked = true;
    site = {
      name: "Instagram collections",
      source: "instagram",
      read: async () => ({ ok: true }),
      reply: () => {
        /** The hourly ceiling is reached while the first collection is read. */
        if (blocked) setSourceCooldown("instagram", 3_600_000);
        const code = collectionReads().at(-1)?.includes("/11/")
          ? "first"
          : "second";
        return { items: [{ media: { code, media_type: 1 } }] };
      },
    };
    const sync = async () => {
      const ev = startSyncEvent({ source: "instagram", accountId: account.id });
      await syncListSource(account, new AbortController().signal, ev);
      return getAccountSync(account.id);
    };

    const startedAt = Date.now();
    const first = await sync();
    expect(Date.now() - startedAt).toBeLessThan(3_600_000);
    expect(saved().all()).toEqual(["first"]);
    expect(first).toMatchObject({ lastFullSyncAt: null });
    expect(first.resumeCursor).toContain("22");

    blocked = false;
    const second = await sync();
    expect(saved().all()).toEqual(["first", "second"]);
    expect(collectionReads()).toHaveLength(2);
    expect(second.resumeCursor).toBeNull();
    expect(second.lastFullSyncAt).not.toBeNull();
  });

  it.each(DIRECT_SOURCES)("%s waits while parked", async (next) => {
    await track(next);
    setSourceCooldown(next, 3_600_000);
    const result = await harvestSourceList(
      next,
      { knownIds: [], accountKey: "did:plc:reader" },
      opts(),
    );
    expect(result).toEqual({ ok: false, reason: "rate_limited" });
    expect(sent).toEqual([]);
  });

  it("parks the Source for as long as a 429 asks", async () => {
    await track("savee");
    const limited = new Response(null, {
      status: 429,
      headers: { "retry-after": "600" },
    });
    expect((await governed("savee")(async () => limited)).status).toBe(429);
    const wait = sourcePausedUntil("savee") - Date.now();
    expect(wait).toBeGreaterThan(590_000);
  });

  const pagesRead = () => sent.filter((url) => url.includes("/feed/saved/"));
  const listPages = () =>
    sent.filter((url) => /\/feed\/saved\/|\/graphql\//.test(url));

  describe("a list longer than the Source allows at once", () => {
    const HOUR = 3_600_000;
    const POSTS_PER_PAGE = 1;
    let pages = 0;
    /** Answers for one list page; tests swap it to turn the walk away. */
    let answer: (page: number) => object;
    let listStatus = 200;
    let account: ConnectedAccount;

    /** Most requests sent within any one hour, from the nth on. */
    const busiestHour = async (from = 0) => {
      const times = z
        .array(z.number())
        .parse(
          (await getDb()).$raw
            .prepare(
              "SELECT requested_at FROM source_request_ledger ORDER BY requested_at",
            )
            .pluck()
            .all(),
        );
      return Math.max(
        ...times
          .slice(from)
          .map((at) => times.filter((t) => t <= at && t > at - HOUR).length),
      );
    };

    async function waitUntilDue(): Promise<void> {
      const { continuation } = await getAccountSync(account.id);
      const at = Date.parse(continuation?.at ?? "");
      expect(at).toBeGreaterThan(Date.now());
      pass(at - Date.now() + 1);
    }

    beforeEach(async () => {
      stepClock();
      await track("instagram");
      answered = Number.POSITIVE_INFINITY;
      listStatus = 200;
      pages = 40;
      answer = (page) => ({
        items: Array.from({ length: POSTS_PER_PAGE }, (_, index) => ({
          media: { code: `p${page}n${index}`, media_type: 1 },
        })),
        more_available: page + 1 < pages,
        next_max_id: `c${page + 1}`,
      });
      cookies = ["sessionid", "ds_user_id"].map((name) => ({
        name,
        value: "42",
        domain: ".instagram.com",
      }));
      site = {
        name: "Instagram saved",
        source: "instagram",
        read: async () => ({ ok: true }),
        reply: () => {
          const cursor = /max_id=c(\d+)/.exec(sent.at(-1) ?? "")?.[1];
          return answer(Number(cursor ?? 0));
        },
        status: () => listStatus,
      };
      account = await createAccount({
        source: "instagram",
        handle: "reader",
        identityKey: "42",
        sync: {
          ...DEFAULT_SOURCE_SYNC_PREFS,
          importScope: { listKinds: ["saved"] },
        },
      });
    });

    afterEach(async () => {
      phase += 1;
      await drive(until(() => inFlight.size === 0));
      await resumeAll();
      await resumeSource("instagram");
      await setPrefs({ system: { fetchOnThisDevice: true } });
    });

    /** Reads until the hourly budget runs out. Most of it is spent already, so a test needs few pages to get there. */
    async function readFirstPart({
      spent = 100,
      ...options
    }: Parameters<typeof syncAccount>[1] & {
      spent?: number;
    } = {}): Promise<number> {
      const insert = (await getDb()).$raw.prepare(
        `INSERT INTO source_request_ledger (source, requested_at, permits)
        VALUES ('instagram', ?, 1)`,
      );
      for (let n = 1; n <= spent; n += 1) insert.run(Date.now() - n * 1000);
      await drive(syncAccount(account.id, options));
      const read = pagesRead().length;
      expect(read).toBeGreaterThan(100 - spent);
      expect(read).toBeGreaterThan(10);
      expect(read).toBeLessThan(pages);
      return read;
    }

    it("reads on by itself once the budget frees up, and reaches the end", async () => {
      pages = 150;
      const read = await readFirstPart({ spent: 0 });
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor: `c${read}`,
        lastFullSyncAt: null,
      });

      await tick();
      expect(pagesRead()).toHaveLength(read);

      const before = sent.length;
      await waitUntilDue();
      await tick();
      expect(pagesRead()).toHaveLength(pages);
      expect(new Set(pagesRead()).size).toBe(pages);
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
      const sync = await getAccountSync(account.id);
      expect(sync).toMatchObject({ resumeCursor: null, continuation: null });
      expect(sync.lastFullSyncAt).not.toBeNull();
      expect(ungoverned).toEqual([]);
      expect(await busiestHour()).toBeLessThanOrEqual(120);
      expect(sent.length).toBeGreaterThan(before);
    });

    it("leaves a fifth of the hour free while it reads on", async () => {
      pages = 400;
      await readFirstPart({ spent: 0 });
      const first = sent.length;
      await waitUntilDue();
      await tick();
      expect(pagesRead().length).toBeLessThan(pages);
      expect(await busiestHour(first)).toBeLessThanOrEqual(96);
      const { continuation } = await getAccountSync(account.id);
      expect(Date.parse(continuation?.at ?? "")).toBeGreaterThan(Date.now());
      expect((await governed("instagram")(async () => new Response())).ok).toBe(
        true,
      );
    });

    it("stays a Fetch Older Saves walk", async () => {
      await patchAccountSync(account.id, {
        lastFullSyncAt: "2026-01-01T00:00:00.000Z",
      });
      await readFirstPart({ forceFull: true });
      expect((await getAccountSync(account.id)).continuation).toMatchObject({
        full: true,
      });
      await waitUntilDue();
      await tick();
      const sync = await getAccountSync(account.id);
      expect(sync.continuation).toBeNull();
      expect(sync.lastFullSyncAt).not.toBe("2026-01-01T00:00:00.000Z");
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
    });

    it("goes on after a restart", async () => {
      await readFirstPart();
      closeDb();
      invalidatePrefs();
      await track("instagram");
      await waitUntilDue();
      await tick();
      expect(pagesRead()).toHaveLength(pages);
    });

    it.each<[string, () => Promise<void>, () => Promise<void>]>([
      [
        "the Source is paused",
        async () => {
          await pauseSource("instagram");
        },
        async () => {
          await resumeSource("instagram");
        },
      ],
      [
        "all downloads are paused",
        async () => {
          await pauseAll();
        },
        async () => {
          await resumeAll();
        },
      ],
      [
        "fetching is off on this device",
        async () => {
          await setPrefs({ system: { fetchOnThisDevice: false } });
        },
        async () => {
          await setPrefs({ system: { fetchOnThisDevice: true } });
        },
      ],
      [
        "automatic fetching is off for the Source",
        async () => {
          await patchAccountSync(account.id, { paused: true });
        },
        async () => {
          await patchAccountSync(account.id, { paused: false });
        },
      ],
      [
        "the Source needs a sign-in",
        async () => {
          await stopSourceForSignIn("instagram");
        },
        async () => {
          await liftSourceAuthStop("instagram");
        },
      ],
    ])("holds while %s, then goes on", async (_, hold, release) => {
      const read = await readFirstPart();
      await waitUntilDue();
      await hold();
      await tick();
      expect(pagesRead()).toHaveLength(read);
      await release();
      await tick();
      expect(pagesRead()).toHaveLength(pages);
    });

    it("holds while offline", async () => {
      const read = await readFirstPart();
      await waitUntilDue();
      await tick(() => false);
      expect(pagesRead()).toHaveLength(read);
    });

    it.each<[string, number, () => void]>([
      [
        "a 429's cooldown",
        3 * HOUR,
        () => setSourceCooldown("instagram", 3 * HOUR),
      ],
      [
        "an at-risk mark",
        1_800_000,
        () => markAtRisk("instagram", "checkpoint"),
      ],
    ])("waits out %s", async (_, ms, stop) => {
      const read = await readFirstPart();
      await waitUntilDue();
      const stoppedAt = Date.now();
      stop();
      await tick();
      expect(pagesRead()).toHaveLength(read);
      await waitUntilDue();
      expect(Date.now() - stoppedAt).toBeGreaterThanOrEqual(ms);
      await tick();
      expect(pagesRead()).toHaveLength(pages);
    });

    it("waits out a 429 that ends the walk partway", async () => {
      answer = ((page) => (n: number) => {
        if (n === 3) setSourceCooldown("instagram", 2 * HOUR);
        return page(n);
      })(answer);
      await drive(syncAccount(account.id));
      const read = pagesRead().length;
      expect(read).toBe(4);
      const { continuation } = await getAccountSync(account.id);
      expect(Date.parse(continuation?.at ?? "") - Date.now()).toBeGreaterThan(
        HOUR,
      );
    });

    it("stops for good once you cancel", async () => {
      const read = await readFirstPart();
      await stopSync(account.id);
      expect((await getAccountSync(account.id)).continuation).toBeNull();
      pass(2 * HOUR);
      await tick();
      expect(pagesRead()).toHaveLength(read);
    });

    it("stops for good when you cancel a part it's reading", async () => {
      const read = await readFirstPart();
      await waitUntilDue();
      await continueListWalks(() => true);
      await drive(until(() => pagesRead().length > read + 3));
      await stopSync(account.id);
      await drive(until(() => inFlight.size === 0));
      const stopped = pagesRead().length;
      expect((await getAccountSync(account.id)).continuation).toBeNull();
      pass(2 * HOUR);
      await tick();
      expect(pagesRead()).toHaveLength(stopped);
    });

    it("goes on after a pause that interrupts it", async () => {
      const read = await readFirstPart();
      await waitUntilDue();
      await continueListWalks(() => true);
      await drive(until(() => pagesRead().length > read + 3));
      await pauseSource("instagram");
      cancelSourceSyncs("instagram");
      await drive(until(() => inFlight.size === 0));
      expect((await getAccountSync(account.id)).resumeCursor).toBe(`c${read}`);

      await resumeSource("instagram");
      await tick();
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
    });

    it("goes on after Pond itself interrupts it, as when the Library closes", async () => {
      await readFirstPart();
      await waitUntilDue();
      await continueListWalks(() => true);
      await drive(until(() => inFlight.size > 0));
      cancelAllSyncs();
      await drive(until(() => inFlight.size === 0));
      /** What it read before it stopped still counts against the hour. */
      await tick();
      expect(await partsRead(5)).toBeLessThan(5);
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
    });

    it("goes on right away when only the page cap ended the walk", async () => {
      const plan = await planContinuation(
        "tumblr",
        {},
        {
          cursor: "next",
          full: false,
          continuing: false,
          created: 10,
          first: "1",
          reread: 0,
          known: 10,
        },
      );
      expect(Date.parse(plan?.at ?? "")).toBeLessThanOrEqual(Date.now());
    });

    it.each<[string, () => void]>([
      ["the page doesn't open", () => (dropped = true)],
      [
        "its first request gets no answer",
        () => {
          answer = () => {
            throw new TypeError("Failed to fetch");
          };
        },
      ],
    ])("tries again when %s", async (_, drop) => {
      const read = await readFirstPart();
      const { resumeCursor } = await getAccountSync(account.id);
      await waitUntilDue();
      const droppedAt = Date.now();
      const list = answer;
      drop();
      await tick();
      const waiting = await getAccountSync(account.id);
      expect(waiting).toMatchObject({
        resumeCursor,
        continuation: { tries: 1 },
      });
      expect(
        Date.parse(waiting.continuation?.at ?? "") - droppedAt,
      ).toBeGreaterThanOrEqual(5 * 60_000);

      dropped = false;
      answer = list;
      await tick();
      await waitUntilDue();
      await tick();
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
      expect(pagesRead().length).toBeGreaterThan(read);
      expect((await getAccountSync(account.id)).continuation).toBeNull();
    });

    it("waits longer after each drop, then leaves the rest to the next fetch", async () => {
      await readFirstPart();
      const { resumeCursor } = await getAccountSync(account.id);
      dropped = true;
      const waits: Array<number> = [];
      for (let drop = 0; drop < 10; drop++) {
        await waitUntilDue();
        const from = Date.now();
        await tick();
        const { continuation } = await getAccountSync(account.id);
        if (!continuation) break;
        waits.push((Date.parse(continuation.at) - from) / 60_000);
      }
      expect(waits.map((minutes) => Math.floor(minutes))).toEqual([
        5, 15, 45, 120,
      ]);
      const asked = sent.length;
      pass(24 * HOUR);
      await tick();
      expect(sent).toHaveLength(asked);
      expect((await getAccountSync(account.id)).resumeCursor).toBe(
        resumeCursor,
      );
    });

    it("starts counting drops again once a part gets through", async () => {
      pages = 400;
      await readFirstPart();
      await waitUntilDue();
      dropped = true;
      await tick();
      dropped = false;
      await waitUntilDue();
      await tick();
      const { continuation } = await getAccountSync(account.id);
      expect(continuation).not.toBeNull();
      expect(continuation?.tries).toBeUndefined();
    });

    it.each([
      ["finds no connection", true],
      ["finds the budget spent", false],
    ])("keeps the plan when Fetch New Saves %s", async (_, offline) => {
      await patchAccountSync(account.id, {
        lastFullSyncAt: "2026-01-01T00:00:00.000Z",
      });
      await readFirstPart({ forceFull: true });
      const { continuation } = await getAccountSync(account.id);
      if (offline) await waitUntilDue();
      dropped = offline;
      await drive(syncAccount(account.id));
      expect(continuation).not.toBeNull();
      expect((await getAccountSync(account.id)).continuation).toEqual(
        continuation,
      );
    });

    it("stops at once when the Source answers with an error", async () => {
      await readFirstPart();
      await waitUntilDue();
      const { resumeCursor } = await getAccountSync(account.id);
      listStatus = 500;
      await tick();
      /** The rest is still unread, so the next fetch has to find its place. */
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor,
        continuation: null,
        lastFullSyncAt: null,
      });
    });

    it("stops when the sign-in has ended", async () => {
      await readFirstPart();
      await waitUntilDue();
      listStatus = 401;
      await tick();
      const sync = await getAccountSync(account.id);
      expect(sync.continuation).toBeNull();
      expect(sync.lastError).toBe("auth_required");
      const asked = sent.length;
      pass(2 * HOUR);
      await tick();
      expect(sent).toHaveLength(asked);
    });

    /** How many parts Pond reads on its own before it gives up. */
    async function partsRead(limit: number): Promise<number> {
      for (let part = 0; part < limit; part += 1) {
        const { continuation } = await getAccountSync(account.id);
        if (!continuation) return part;
        pass(Math.max(0, Date.parse(continuation.at) - Date.now()) + 1);
        await tick();
      }
      return limit;
    }

    it("stops when its place has expired and nothing in the list is new", async () => {
      pages = 1000;
      const list = answer;
      await readFirstPart();
      answer = (page) => (page > 95 ? { items: [] } : list(page));
      expect(await partsRead(6)).toBe(1);
    });

    it("stops when the list repeats itself without end", async () => {
      pages = 1000;
      const list = answer;
      await readFirstPart();
      /** Long enough that no one part gives up on its own; what the parts read again has to add up. */
      answer = (page) => ({ ...list(page % 50), next_max_id: `c${page + 1}` });
      expect(await partsRead(8)).toBeLessThan(8);
    });

    it("keeps its place through scheduled fetches and Fetch New Saves", async () => {
      await patchAccountSync(account.id, {
        lastFullSyncAt: "2026-01-01T00:00:00.000Z",
      });
      const read = await readFirstPart({ forceFull: true });
      const waiting = await getAccountSync(account.id);
      await drive(syncAccount(account.id, { trigger: "cron", maxItems: 150 }));
      expect(pagesRead()).toHaveLength(read);

      await waitUntilDue();
      await drive(syncAccount(account.id));
      expect(pagesRead().length).toBeGreaterThan(read);
      expect(pagesRead().length).toBeLessThan(read + 5);
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor: waiting.resumeCursor,
        continuation: waiting.continuation,
      });
    });

    it("saves the whole list when a scheduled fetch is the first to read it", async () => {
      pages = 20;
      await drive(syncAccount(account.id, { trigger: "cron", maxItems: 10 }));
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
      expect((await getAccountSync(account.id)).lastFullSyncAt).not.toBeNull();
    });

    it("lets a scheduled fetch finish a walk an earlier version left behind", async () => {
      const read = await readFirstPart();
      await patchAccountSync(account.id, { continuation: null });
      pass(2 * HOUR);
      await drive(syncAccount(account.id, { trigger: "cron", maxItems: 10 }));
      expect(pagesRead()).toHaveLength(pages);
      expect(pagesRead().length).toBeGreaterThan(read);
      expect(await savedCount()).toBe(pages * POSTS_PER_PAGE);
    });

    it("goes on after a scheduled fetch that ran out before the posts it knows", async () => {
      await patchAccountSync(account.id, {
        lastFullSyncAt: "2026-01-01T00:00:00.000Z",
      });
      pages = 60;
      const known = Array.from({ length: 20 }, (_, page) => `p${page + 40}n0`);
      await seedSaves(account, known);
      await readFirstPart({ trigger: "cron", maxItems: 10 });
      expect(await savedCount()).toBeLessThan(pages);
      await waitUntilDue();
      await tick();
      expect(await savedCount()).toBe(pages);
      expect(pagesRead()).toHaveLength(42);
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor: null,
        continuation: null,
      });
    });
  });

  async function restart(): Promise<void> {
    closeDb();
    invalidatePrefs();
    await track(source);
    pass(3_600_000);
  }

  describe("a fetch for new posts", () => {
    const POSTS_PER_PAGE = 20;
    /** Every list newest first, as the site shows it. */
    let saved: Array<string> = [];
    let liked: Array<string> = [];
    /** The site parks Pond after this many more pages. */
    let pagesAllowed = Number.POSITIVE_INFINITY;
    let account: ConnectedAccount;

    /** One page of a list, in each site's own shape. */
    function listReply(url: string) {
      const list = url.includes("/Likes") ? liked : saved;
      const at = Number(/["=]c(\d+)/.exec(decodeURIComponent(url))?.[1] ?? 0);
      const ids = list.slice(at, at + POSTS_PER_PAGE);
      const next =
        at + POSTS_PER_PAGE < list.length ? `c${at + POSTS_PER_PAGE}` : null;
      const user = { username: "maker", screen_name: "maker", name: "Maker" };
      if (source === "instagram") {
        return {
          items: ids.map((code) => ({
            media: { code, media_type: 1, user, caption: `Post ${code}` },
          })),
          more_available: next !== null,
          next_max_id: next,
        };
      }
      if (source === "threads") {
        return {
          edges: ids.map((code) => ({
            node: { code, user, caption: `Post ${code}` },
          })),
          page_info: { has_next_page: next !== null, end_cursor: next },
        };
      }
      const entries = ids.map((id) => ({
        entryId: `tweet-${id}`,
        content: {
          entryType: "TimelineTimelineItem",
          itemContent: {
            __typename: "TimelineTweet",
            tweet_results: {
              result: {
                __typename: "Tweet",
                rest_id: id,
                legacy: { id_str: id, full_text: `Post ${id}` },
                core: { user_results: { result: { core: user } } },
              },
            },
          },
        },
      }));
      const cursor = { entryId: "cursor-bottom", content: { value: next } };
      const instructions = [
        {
          type: "TimelineAddEntries",
          entries: next ? [...entries, cursor] : entries,
        },
      ];
      return { data: { bookmark_timeline_v2: { timeline: { instructions } } } };
    }

    async function connect(
      next: Source,
      listKinds: Array<ListKind> = ["saved"],
    ): Promise<void> {
      await track(next);
      site = {
        name: next,
        source: next,
        read: async () => ({ ok: true }),
        globals: {
          __pondBookmarksRequest: { url: "/graphql/a/Bookmarks" },
          __pondLikesRequest: { url: "/graphql/a/Likes" },
          scrollBy(this: typeof globalThis) {
            const request = { url: "/graphql/query", method: "GET" };
            Object.assign(this, { __pondThreadsSavedRequest: request });
          },
        },
        reply: () => {
          pagesAllowed -= 1;
          if (pagesAllowed === 0) setSourceCooldown(next, 3_600_000);
          return listReply(sent.at(-1) ?? "");
        },
      };
      account = await createAccount({
        source: next,
        handle: "reader",
        identityKey: "42",
        sync: {
          ...DEFAULT_SOURCE_SYNC_PREFS,
          lastFullSyncAt: "2026-01-01T00:00:00.000Z",
          tweetLinksRepairedAt: "2026-01-01T00:00:00.000Z",
          importScope: { listKinds },
        },
      });
    }

    /** A long import saves the newest part first, so the oldest posts have the latest `savedAt`. */
    async function importInTwoParts(ids: Array<string>): Promise<void> {
      await seedSaves(account, ids.slice(0, 400), 1000);
      await seedSaves(account, ids.slice(400), 2000);
    }

    /** What an every-few-hours fetch runs. */
    const scheduled = () =>
      drive(syncAccount(account.id, { trigger: "cron", maxItems: 150 }));

    beforeEach(() => {
      stepClock();
      answered = Number.POSITIVE_INFINITY;
      cookies = [
        { name: "sessionid", domain: ".instagram.com" },
        { name: "ds_user_id", domain: ".instagram.com" },
        { name: "sessionid", domain: ".threads.com" },
        { name: "auth_token", domain: ".x.com" },
      ].map((cookie) => ({ ...cookie, value: "42" }));
      saved = [];
      liked = [];
      pagesAllowed = Number.POSITIVE_INFINITY;
    });

    it.each<Source>(["instagram", "twitter", "threads"])(
      "stops after two known pages of a large %s import",
      async (next) => {
        await connect(next);
        saved = posts(2000);
        await importInTwoParts(saved);
        await drive(syncAccount(account.id));
        expect(listPages()).toHaveLength(2);
        expect(await queued()).toBe(0);
      },
    );

    it("stops after two known pages when every Save has the same date", async () => {
      await connect("instagram");
      saved = posts(2000);
      await seedSaves(account, saved, 1000);
      /** Full statistics let the planner read by date, which leaves the order of equal dates to the Save ID. */
      (await getDb()).$raw.exec("PRAGMA analysis_limit = 0; ANALYZE");
      await drive(syncAccount(account.id));
      expect(listPages()).toHaveLength(2);
      expect(await queued()).toBe(0);
    });

    it.each<Source>(["instagram", "twitter", "threads"])(
      "saves all 300 new %s posts from one scheduled fetch",
      async (next) => {
        await connect(next);
        saved = posts(360);
        await seedSaves(account, saved.slice(300));
        await scheduled();
        expect(await savedCount()).toBe(360);
        expect(listPages()).toHaveLength(17);
      },
    );

    it("saves every new post after Pond quits while it reads the list", async () => {
      await connect("instagram");
      saved = posts(310);
      await seedSaves(account, saved.slice(250));
      const reading = scheduled();
      await until(() => listPages().length > 3);
      cancelAllSyncs();
      await reading;
      expect(await savedCount()).toBe(60);
      await restart();
      await scheduled();
      expect(await savedCount()).toBe(310);
    });

    it.each<Source>(["instagram", "twitter", "threads"])(
      "saves the rest after Pond quits while it stores new %s posts",
      async (next) => {
        await connect(next);
        saved = posts(310);
        await seedSaves(account, saved.slice(250));
        await quitAfterFirstGroup();
        await scheduled();
        const stored = Number(await savedCount());
        expect(stored).toBeGreaterThan(60);
        expect(stored).toBeLessThan(310);
        await restart();
        await scheduled();
        expect(await savedCount()).toBe(310);
      },
    );

    it.each<Source>(["instagram", "twitter", "threads"])(
      "downloads the newest posts of a first %s import first",
      async (next) => {
        await connect(next);
        await patchAccountSync(account.id, { lastFullSyncAt: null });
        saved = posts(300);
        await drive(syncAccount(account.id));
        expect(await savedCount()).toBe(300);
        const claimed = await claimDueTasks({
          owner: "test",
          limit: 5,
          availableInteractive: 0,
          availableBackground: 5,
          availableByOp: { harvest_metadata: 5 },
        });
        const sourceId = (await getDb()).$raw
          .prepare("SELECT source_id FROM saves WHERE id = ?")
          .pluck();
        expect(claimed.map((task) => sourceId.get(task.saveId))).toEqual(
          saved.slice(0, 5),
        );
      },
    );

    it.each<Source>(["instagram", "twitter", "threads"])(
      "saves the rest after Pond quits while it stores a first %s import",
      async (next) => {
        await connect(next);
        await patchAccountSync(account.id, { lastFullSyncAt: null });
        saved = posts(300);
        await quitAfterFirstGroup();
        await drive(syncAccount(account.id));
        const stored = Number(await savedCount());
        expect(stored).toBeGreaterThan(0);
        expect(stored).toBeLessThan(300);
        await restart();
        await scheduled();
        expect(await savedCount()).toBe(300);
      },
    );

    async function continueWhenDue(): Promise<void> {
      const { continuation } = await getAccountSync(account.id);
      const at = Date.parse(continuation?.at ?? "");
      expect(at).toBeGreaterThan(Date.now());
      pass(at - Date.now() + 1);
      await tick();
    }

    describe.each<Source>(["twitter", "threads"])("cut short on %s", (next) => {
      beforeEach(async () => {
        await connect(next);
        saved = posts(360);
        await seedSaves(account, saved.slice(300));
        pagesAllowed = 4;
        await scheduled();
        expect(await savedCount()).toBe(60 + 4 * POSTS_PER_PAGE);
      });

      it("goes on by itself until it reaches the posts it knows", async () => {
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor: "new:saved:c80",
          continuation: { full: false },
        });
        await continueWhenDue();
        expect(await savedCount()).toBe(360);
        expect(listPages()).toHaveLength(17);
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor: null,
          continuation: null,
        });
      });

      it("goes on from its new place when it is cut short again", async () => {
        pagesAllowed = 3;
        await continueWhenDue();
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor: "new:saved:c140",
        });
        await continueWhenDue();
        expect(await savedCount()).toBe(360);
        expect(listPages()).toHaveLength(17);
      });

      it("goes on after Pond quits before the rest is due", async () => {
        await restart();
        await tick();
        expect(await savedCount()).toBe(360);
      });

      it("keeps its place when you fetch new posts yourself", async () => {
        const { resumeCursor, continuation } = await getAccountSync(account.id);
        expect(continuation).not.toBeNull();
        pass(Date.parse(continuation?.at ?? "") - Date.now() + 1);
        saved.unshift(...posts(POSTS_PER_PAGE, 9000));
        await drive(syncAccount(account.id));
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor,
          continuation,
        });
      });
    });

    it.each([
      { cancelled: false, title: "while the rest waits" },
      { cancelled: true, title: "after you cancel the rest" },
    ])("reads the whole list for Fetch Older Saves $title", async (run) => {
      await connect("twitter", ["saved", "liked"]);
      saved = posts(140);
      await seedSaves(account, saved.slice(0, 100));
      liked = posts(200, 5000);
      await seedSaves(account, liked.slice(160), 1000, "liked");
      pagesAllowed = 5;
      await scheduled();
      const { continuation } = await getAccountSync(account.id);
      pass(Date.parse(continuation?.at ?? "") - Date.now() + 1);
      if (run.cancelled) await stopSync(account.id);
      await drive(syncAccount(account.id, { forceFull: true }));
      expect(await savedCount()).toBe(340);
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor: null,
        continuation: null,
      });
    });

    it("reads bookmarks turned on while a fetch of X Likes is cut short", async () => {
      await connect("twitter", ["liked"]);
      saved = posts(140);
      await seedSaves(account, saved.slice(0, 40));
      liked = posts(200, 5000);
      await seedSaves(account, liked.slice(160), 1000, "liked");
      pagesAllowed = 3;
      const running = scheduled();
      await until(() => listPages().length > 0);
      await patchAccountSync(account.id, {
        importScope: { listKinds: ["saved", "liked"] },
        lastFullSyncAt: null,
        resumeCursor: null,
        continuation: null,
      });
      await running;
      pass(5 * 3_600_000);
      await drive(syncAccount(account.id));
      expect(await savedCount()).toBe(340);
    });

    /** Reads bookmarks and part of Likes, then loses the connection. */
    async function dropDuringFirstLikes(): Promise<void> {
      await connect("twitter", ["saved", "liked"]);
      await patchAccountSync(account.id, { lastFullSyncAt: null });
      saved = posts(100);
      liked = posts(200, 5000);
      pagesAllowed = 8;
      await drive(syncAccount(account.id));
      const { resumeCursor } = await getAccountSync(account.id);
      expect(resumeCursor).toBe("liked:c60");
      dropped = true;
      await continueWhenDue();
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor,
        lastFullSyncAt: null,
        continuation: { tries: 1 },
      });
    }

    it("finishes the Likes of a first import after the connection drops", async () => {
      await dropDuringFirstLikes();
      dropped = false;
      await continueWhenDue();
      expect(await savedCount()).toBe(300);
      expect((await getAccountSync(account.id)).lastFullSyncAt).not.toBeNull();
    });

    it("goes back to bookmarks when X Likes never load", async () => {
      await dropDuringFirstLikes();
      for (const _ of [2, 3, 4, 5]) await continueWhenDue();
      expect((await getAccountSync(account.id)).continuation).toBeNull();
      dropped = false;
      unreachable = /likes/i;
      saved = [...posts(5, 9000), ...saved];
      await scheduled();
      pass(12 * 3_600_000);
      await scheduled();
      expect(await savedCount()).toBe(165);
    });

    it.each([
      { cancelled: false, title: "waits" },
      { cancelled: true, title: "is cancelled" },
    ])(
      "starts Fetch Older Saves at the top while the rest of an Instagram fetch $title",
      async (run) => {
        await connect("instagram");
        saved = posts(360);
        await seedSaves(account, saved.slice(300));
        pagesAllowed = 4;
        await scheduled();
        const { continuation } = await getAccountSync(account.id);
        pass(Date.parse(continuation?.at ?? "") - Date.now() + 1);
        if (run.cancelled) await stopSync(account.id);
        saved = [...posts(POSTS_PER_PAGE, 9000), ...saved];
        await drive(syncAccount(account.id, { forceFull: true }));
        expect(await savedCount()).toBe(380);
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor: null,
          continuation: null,
        });
      },
    );

    it("finishes Fetch Older Saves over several clicks when you cancel each one", async () => {
      await connect("instagram");
      saved = posts(200);
      for (let click = 0; click < 4; click += 1) {
        pagesAllowed = 3;
        await drive(syncAccount(account.id, { forceFull: true }));
        await stopSync(account.id);
        pass(2 * 3_600_000);
      }
      expect(await savedCount()).toBe(200);
      expect(listPages()).toHaveLength(10);
    });

    it("continues a place that an older Pond stored over a newer one's", async () => {
      await connect("instagram");
      saved = posts(400);
      pagesAllowed = 10;
      await drive(syncAccount(account.id, { forceFull: true }));
      expect(await savedCount()).toBe(200);
      /** Pond 2.12.10 replaces `resumeCursor` and leaves this field as it was. */
      await patchAccountSync(account.id, { newPostsCursor: "c80" });
      pagesAllowed = 10;
      await continueWhenDue();
      expect(await savedCount()).toBe(400);
    });

    it("keeps fetching after a change of what to import and a dropped connection", async () => {
      await connect("twitter");
      saved = posts(360);
      await seedSaves(account, saved.slice(300));
      pagesAllowed = 4;
      await scheduled();
      let change: Promise<unknown> | undefined;
      const unsubscribe = subscribeToSyncStatus(({ state }) => {
        if (state !== "running") return;
        change ??= patchAccountSync(account.id, {
          importScope: { listKinds: ["saved", "liked"] },
          lastFullSyncAt: null,
          resumeCursor: null,
          continuation: null,
        });
      });
      dropped = true;
      await continueWhenDue();
      unsubscribe();
      await change;
      expect((await getAccountSync(account.id)).continuation).toBeNull();
      dropped = false;
      pass(5 * 3_600_000);
      await scheduled();
      expect(await savedCount()).toBe(360);
    });

    it.each<Source>(["twitter", "threads"])(
      "doesn't hold back %s when it's cut short before any new post",
      async (next) => {
        await connect(next);
        saved = posts(100);
        await seedSaves(account, saved);
        pagesAllowed = 1;
        await scheduled();
        expect(await getAccountSync(account.id)).toMatchObject({
          resumeCursor: null,
          continuation: null,
        });
      },
    );

    it("says how to get new posts that X refused partway", async () => {
      await connect("twitter");
      saved = posts(360);
      await seedSaves(account, saved.slice(300));
      refusal = 401;
      answered = 4;
      const messages: Array<string | undefined> = [];
      const unsubscribe = subscribeToSyncStatus(({ message }) =>
        messages.push(message),
      );
      await scheduled();
      unsubscribe();
      expect(messages.at(-1)).toContain("Use Fetch Older Saves to get them.");
      expect((await getAccountSync(account.id)).continuation).toBeNull();
    });

    it("goes on with X Likes that were cut short", async () => {
      await connect("twitter", ["saved", "liked"]);
      saved = posts(100);
      await seedSaves(account, saved);
      liked = posts(200, 5000);
      await seedSaves(account, liked.slice(160), 1000, "liked");
      pagesAllowed = 5;
      await scheduled();
      expect(await getAccountSync(account.id)).toMatchObject({
        resumeCursor: "new:liked:c60",
      });
      const before = listPages().length;
      await continueWhenDue();
      expect(await savedCount()).toBe(300);
      expect(
        listPages()
          .slice(before)
          .every((url) => url.includes("/Likes")),
      ).toBe(true);
    });

    it("saves a new Like beside a large list of bookmarks", async () => {
      await connect("twitter", ["saved", "liked"]);
      saved = posts(2000);
      await importInTwoParts(saved);
      const [like, ...older] = posts(41, 5000);
      liked = [`${like}`, ...older];
      await seedSaves(account, older, 1000, "liked");
      await scheduled();
      expect(await savedCount()).toBe(2041);
      expect(listPages()).toHaveLength(5);
    });

    it("knows a split post and a trashed one however long ago they were saved", async () => {
      await connect("instagram");
      saved = posts(2000);
      await importInTwoParts(saved);
      const { $raw } = await getDb();
      const [, split, , trashed] = saved;
      const raw = JSON.stringify({ split: { sourceId: split } });
      $raw
        .prepare(
          `UPDATE saves SET source_id = source_id || ' 3f9a1c', raw_json = ?, raw_slim = ?
          WHERE source_id = ?`,
        )
        .run(raw, raw, split);
      $raw
        .prepare("UPDATE saves SET deleted_at = 1 WHERE source_id = ?")
        .run(trashed);
      await scheduled();
      expect(await savedCount()).toBe(1999);
      expect(listPages()).toHaveLength(2);
      expect(await queued()).toBe(0);
    });

    it("heals a failed Save on the first page of a large list", async () => {
      await connect("instagram");
      saved = posts(2000);
      await importInTwoParts(saved);
      const { $raw } = await getDb();
      $raw
        .prepare("UPDATE saves SET status = 'failed' WHERE source_id = ?")
        .run(saved[2]);
      const messages: Array<string | undefined> = [];
      const unsubscribe = subscribeToSyncStatus(({ message }) =>
        messages.push(message),
      );
      await scheduled();
      unsubscribe();
      expect(messages.at(-1)).toBe("Queued 0 new + recovered 1.");
      expect(
        $raw
          .prepare("SELECT status, title FROM saves WHERE source_id = ?")
          .get(saved[2]),
      ).toEqual({ status: "ingesting", title: `Post ${saved[2]}` });
    });
  });

  it.each(
    IN_PAGE_WALKS.filter(({ name }) =>
      ["Twitter bookmarks", "Threads saved"].includes(name),
    ),
  )("$name go on by themselves too", async (walk) => {
    stepClock();
    await track(walk.source);
    answered = 60;
    let limited = true;
    site = {
      ...walk,
      reply: (n) => {
        if (limited && n > 3) setSourceCooldown(walk.source, 3_600_000);
        return walk.reply(n);
      },
    };
    const account = await createAccount({
      source: walk.source,
      handle: "reader",
      identityKey: "42",
      sync: {
        ...DEFAULT_SOURCE_SYNC_PREFS,
        importScope: { listKinds: ["saved"] },
      },
    });
    await drive(syncAccount(account.id));
    const first = await getAccountSync(account.id);
    expect(first.resumeCursor).toMatch(/^saved:/);
    const at = Date.parse(first.continuation?.at ?? "");
    expect(at).toBeGreaterThan(Date.now());

    limited = false;
    const read = sent.length;
    pass(at - Date.now() + 1);
    await drive(syncAccount(account.id, { trigger: "continue" }));
    expect(sent.length).toBeGreaterThan(read + 3);
    /** The network fails at last, and a walk the Source turned down isn't asked for again. */
    expect((await getAccountSync(account.id)).resumeCursor).not.toBe(
      first.resumeCursor,
    );
  });

  it.each(
    IN_PAGE_WALKS.filter(({ name }) =>
      ["Twitter bookmarks", "Threads saved"].includes(name),
    ).flatMap((walk) =>
      [true, false].map((own) => ({
        walk,
        own,
        title: own ? "a refused page ends" : "a refused post does not end",
      })),
    ),
  )("$title $walk.name", async ({ walk, own }) => {
    stepClock();
    await track(walk.source);
    answered = 60;
    site = {
      ...walk,
      reply: (n) => {
        if (own && n === 4) answered = 4;
        if (!own && n === 4) {
          /** While the walk waits its turn, the queue hears back about a post and the wait grows too long. */
          setSourceCooldown(walk.source, 60_000);
          setTimeout(() => {
            withSourceTaskLease("post", () =>
              report(walk.source, { ok: false, status: 403 }),
            );
            setSourceCooldown(walk.source, 3_600_000);
          }, 10_000);
        }
        return walk.reply(n);
      },
    };
    refusal = 403;
    const account = await createAccount({
      source: walk.source,
      handle: "reader",
      identityKey: "42",
      sync: {
        ...DEFAULT_SOURCE_SYNC_PREFS,
        importScope: { listKinds: ["saved"] },
      },
    });
    await drive(syncAccount(account.id));
    const sync = await getAccountSync(account.id);
    expect(sync.resumeCursor).toMatch(/^saved:/);
    expect(sync.continuation === null).toBe(own);
  });
});
