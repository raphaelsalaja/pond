// @vitest-environment node

import { runInContext } from "node:vm";
import { isJsonValue } from "@pond/schema/json";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { readCollectionsReply } from "../lib/collections-reply";
import type { CollectionsResult } from "../lib/collections-reply";
import { buildTiktokCollectionsExpression } from "./collections";

const SEC_UID = "MS4wLjABAAAAexampleSecUid_-123";

const HYDRATION = `<script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify(
  {
    __DEFAULT_SCOPE__: {
      "webapp.user-detail": {
        userInfo: { user: { uniqueId: "pond.fan", secUid: SEC_UID } },
      },
    },
  },
)}</script>`;

function card(title: string, id: string, label: string, count: string) {
  return `<div data-e2e="collection-list-item">
    <a href="/@pond.fan/collection/${encodeURIComponent(title)}-${id}"><img src="x.jpg"></a>
    <div data-e2e="collection-card-footer"><span>${label}</span><span>${count}</span></div>
  </div>`;
}

const CARDS = [
  card("Recipes", "7301", "Recipes", "12 videos"),
  card("Dance moves", "7302", "Dance moves", "3 videos"),
].join("");

/** A profile whose Favorites tab uses the `favorite-tab` name the list scraper also accepts. */
const PROFILE_FAVORITE_TAB = `${HYDRATION}
  <div role="tablist">
    <p role="tab" data-e2e="videos-tab">Videos</p>
    <p role="tab" data-e2e="favorite-tab">Favorites</p>
    <p role="tab" data-e2e="liked-tab">Liked</p>
  </div>
  <div><button data-e2e="sub-tab-collections">Collections</button></div>
  ${CARDS}`;

interface Reply {
  status: number;
  body: string;
}

async function list(
  html: string,
  replies: Array<Reply> = [],
): Promise<{ result: CollectionsResult; requested: Array<URL> }> {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, {
    url: "https://www.tiktok.com/@pond.fan",
    runScripts: "outside-only",
  });
  const requested: Array<URL> = [];
  let clock = 0;
  const RealDate = dom.window.Date;
  /** Every read moves the clock a second on, so tab waits give up at once. */
  class FastDate extends RealDate {
    static override now(): number {
      clock += 1000;
      return clock;
    }
  }
  Object.assign(dom.window, {
    Date: FastDate,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    scrollTo: () => {},
    fetch: async (url: string) => {
      requested.push(new URL(url, "https://www.tiktok.com"));
      const reply = replies.shift() ?? { status: 200, body: "" };
      return new Response(reply.body, { status: reply.status });
    },
  });
  const value: unknown = await runInContext(
    buildTiktokCollectionsExpression(),
    dom.getInternalVMContext(),
  );
  const received: unknown = structuredClone(value);
  if (!isJsonValue(received)) throw new Error("reply isn't JSON");
  return { result: readCollectionsReply(received), requested };
}

function apiPage(
  collections: Array<{ collectionId: string; name: string; total: number }>,
  page: { hasMore: boolean; cursor: string },
): Reply {
  return {
    status: 200,
    body: JSON.stringify({
      statusCode: 0,
      collectionList: collections,
      ...page,
    }),
  };
}

describe("TikTok collections", () => {
  it("reads every page of the collection list endpoint", async () => {
    const { result, requested } = await list(PROFILE_FAVORITE_TAB, [
      apiPage([{ collectionId: "7301", name: "Recipes", total: 12 }], {
        hasMore: true,
        cursor: "30",
      }),
      apiPage([{ collectionId: "7302", name: "Dance moves", total: 3 }], {
        hasMore: false,
        cursor: "60",
      }),
    ]);
    expect(result).toEqual({
      ok: true,
      collections: [
        { id: "7301", name: "Recipes", itemCount: 12 },
        { id: "7302", name: "Dance moves", itemCount: 3 },
      ],
    });
    expect(requested.map((url) => url.pathname)).toEqual([
      "/api/user/collection_list/",
      "/api/user/collection_list/",
    ]);
    expect(requested.map((url) => url.searchParams.get("cursor"))).toEqual([
      "0",
      "30",
    ]);
    expect(requested[0]?.searchParams.get("secUid")).toBe(SEC_UID);
  });

  it("falls back to the cards under a `favorite-tab` when the endpoint answers empty", async () => {
    const { result } = await list(PROFILE_FAVORITE_TAB, [
      { status: 200, body: "" },
    ]);
    expect(result).toEqual({
      ok: true,
      collections: [
        { id: "7301", name: "Recipes", itemCount: 12 },
        { id: "7302", name: "Dance moves", itemCount: 3 },
      ],
    });
  });

  it("finds the Favorites tab by its text when it has no data-e2e name", async () => {
    const html = `${HYDRATION}
      <div role="tablist"><button role="tab">Favourites</button></div>
      <div><p role="tab">Collections</p></div>
      ${CARDS}`;
    const { result } = await list(html, [{ status: 403, body: "" }]);
    expect(result).toMatchObject({
      ok: true,
      collections: [{ id: "7301" }, { id: "7302" }],
    });
  });

  it("reads plain collection links when the cards lose their data-e2e name", async () => {
    const html = `${HYDRATION}
      <p role="tab" data-e2e="favorites-tab">Favorites</p>
      <button data-e2e="sub-tab-collections">Collections</button>
      <a href="/@pond.fan/collection/Road%20trips-7303">Road trips</a>`;
    const { result } = await list(html);
    expect(result).toEqual({
      ok: true,
      collections: [{ id: "7303", name: "Road trips", itemCount: null }],
    });
  });

  it("lists nothing when Favorites has no Collections switcher", async () => {
    const html = `${HYDRATION}<p role="tab" data-e2e="favorites-tab">Favorites</p>`;
    const { result } = await list(html);
    expect(result).toEqual({ ok: true, collections: [] });
  });

  it("says which step failed when the profile has no Favorites tab", async () => {
    const { result } = await list(HYDRATION, [{ status: 200, body: "" }]);
    expect(result).toEqual({
      ok: false,
      reason: "unknown",
      detail: "api empty body; no favorites tab on /@pond.fan",
    });
  });

  it("names a page with no profile data", async () => {
    const { result, requested } = await list("<main></main>");
    expect(result).toEqual({
      ok: false,
      reason: "unknown",
      detail: "api no secUid; no favorites tab on /@pond.fan",
    });
    expect(requested).toEqual([]);
  });

  it("reports a non-zero API status", async () => {
    const { result } = await list(HYDRATION, [
      { status: 200, body: JSON.stringify({ statusCode: 10_201 }) },
    ]);
    expect(result).toMatchObject({
      reason: "unknown",
      detail: expect.stringMatching(/^api status 10201;/),
    });
  });

  it("reports a verification prompt as a checkpoint", async () => {
    const html = `${HYDRATION}<div id="captcha-container"><div class="captcha_verify_container"></div></div>`;
    const { result } = await list(html, [{ status: 200, body: "" }]);
    expect(result).toEqual({
      ok: false,
      reason: "checkpoint",
      detail: "api empty body",
    });
  });
});
