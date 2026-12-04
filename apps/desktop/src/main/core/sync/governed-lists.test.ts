import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_SOURCE_SYNC_PREFS } from "@pond/schema/db";
import type { Source } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app, BrowserWindow, session } from "electron";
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
import { closeDb, getDb, getGlobalDb } from "../../db";
import { invalidatePaths, resolvePaths } from "../../paths";
import {
  setSourceCooldown,
  sourcePausedUntil,
} from "../pipeline/rate-governor";
import { governed } from "../pipeline/request-pace";
import { invalidatePrefs } from "../prefs";
import {
  harvestSourceCollections,
  harvestSourceList,
  harvestThreadsList,
  harvestTwitterBookmarks,
} from "../refresh/harvest-window";
import { disposeHiddenWindow } from "../refresh/harvest-window/pool";
import { latestPinterestPins } from "../refresh/harvest/pinterest/resource";
import { harvestSubstackSubscriptions } from "../refresh/harvest/substack/api";
import { listArenaWatch } from "../watch/arena";
import { listPinterestWatch } from "../watch/pinterest-rss";
import { ensureAccountHandle } from "./account-key";
import { LIST_HARVEST_SOURCES } from "./run-list";

const PARTITION = "persist:pond-test";
/** Every list keeps offering another page, so the network fails after this many requests. */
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
  let permits: Database.Statement | undefined;

  function send(url: string): Response {
    sent.push(url);
    if (sent.length > Number(permits?.get(source))) ungoverned.push(url);
    if (sent.length > ANSWERED_REQUESTS) {
      return new Response("", { status: 500 });
    }
    const { hostname, pathname } = new URL(url);
    const html =
      url === "https://www.tumblr.com/" ||
      (hostname === "vimeo.com" && pathname !== "/_next/viewer");
    return new Response(html ? HTML : JSON.stringify(REPLY));
  }

  const page = async (url: string) => send(url);

  /** bsky.app opens and answers its Saved tab; any other page fails to load. */
  class Page extends EventEmitter {
    setWindowOpenHandler(): void {}
    setAudioMuted(): void {}
    async loadURL(url: string): Promise<void> {
      send(url);
      if (!url.startsWith("https://bsky.app")) throw new Error("offline");
      this.emit("did-finish-load");
    }
    async executeJavaScript(expression: string) {
      if (!expression.includes("getBookmarks")) {
        return { did: "did:plc:reader", handle: "reader", exp: 9e12 };
      }
      const { status } = send("https://bsky.app/getBookmarks");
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
    sent = [];
    ungoverned = [];
    const jar = {
      fetch: page,
      setUserAgent: () => {},
      cookies: { get: async () => [], set: async () => {} },
      webRequest: { onBeforeRequest: () => {}, onBeforeSendHeaders: () => {} },
    };
    Object.assign(session, { fromPartition: () => jar });
    Object.defineProperties(BrowserWindow.prototype, {
      webContents: { configurable: true, get: pageOf },
      on: { configurable: true, value: () => {} },
    });
    /** The governor waits seconds between requests, so the clock jumps to each timer. */
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    vi.setTimerTickMode("nextTimerAsync");
  });

  const pages = new WeakMap<BrowserWindow, Page>();
  function pageOf(this: BrowserWindow): Page {
    const page = pages.get(this) ?? new Page();
    pages.set(this, page);
    return page;
  }

  afterEach(() => {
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
      { partition: PARTITION },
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
      "Twitter bookmarks",
      "twitter",
      () => harvestTwitterBookmarks({ knownIds: [] }, { partition: PARTITION }),
    ],
    [
      "Threads saved",
      "threads",
      () =>
        harvestThreadsList("saved", { knownIds: [] }, { partition: PARTITION }),
    ],
    [
      "Substack subscriptions",
      "substack",
      () =>
        harvestSubstackSubscriptions(
          { since: "2026-01-01T00:00:00.000Z", limit: 1 },
          PARTITION,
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
          { partition: PARTITION },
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
          { partition: PARTITION },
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
          PARTITION,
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

  it.each(DIRECT_SOURCES)("%s waits while parked", async (next) => {
    await track(next);
    setSourceCooldown(next, 3_600_000);
    const result = await harvestSourceList(
      next,
      { knownIds: [], accountKey: "did:plc:reader" },
      { partition: PARTITION },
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
});
