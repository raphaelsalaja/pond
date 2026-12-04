// @vitest-environment node

import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { buildTiktokListExpression } from "./list";
import type { TiktokListArgs } from "./list";

const COLLECTION_ID = "7700117569399376661";

const video = (id: string) => `<a href="/@maker/video/${id}"></a>`;

const photo = (id: string) => `<a href="/@maker/photo/${id}"></a>`;

/** TikTok's notifications panel links each repost of yours that someone liked. */
const NOTIFICATIONS = `<nav><div data-e2e="inbox-notifications">
  <div data-e2e="inbox-list">
    <div data-e2e="inbox-list-item">${video("901")}</div>
    <div data-e2e="inbox-list-item">${video("902")}</div>
  </div>
</div></nav>`;

interface Reply {
  status?: number;
  body: string;
}

const item = (id: string) => ({ id, author: { uniqueId: "maker" } });

function page(
  itemList: Array<ReturnType<typeof item> & { imagePost?: object }>,
  more: { hasMore: boolean; cursor: string },
): Reply {
  return { body: JSON.stringify({ statusCode: 0, itemList, ...more }) };
}

async function walk(
  html: string,
  args: TiktokListArgs,
  replies: Array<Reply> = [],
): Promise<{ result: unknown; requested: Array<URL> }> {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, {
    url: `https://www.tiktok.com/@pond.fan/collection/Pond-${COLLECTION_ID}`,
    runScripts: "outside-only",
  });
  const requested: Array<URL> = [];
  let clock = 0;
  const RealDate = dom.window.Date;
  /** Every read moves the clock a second on, so page waits give up at once. */
  class FastDate extends RealDate {
    static override now(): number {
      clock += 1000;
      return clock;
    }
  }
  Object.assign(dom.window, {
    Date: FastDate,
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    scrollBy: () => {},
    fetch: async (url: string) => {
      requested.push(new URL(url, "https://www.tiktok.com"));
      const reply = replies.shift() ?? { body: "" };
      return new Response(reply.body, { status: reply.status ?? 200 });
    },
  });
  const value: unknown = await runInContext(
    buildTiktokListExpression(args),
    dom.getInternalVMContext(),
  );
  return { result: structuredClone(value), requested };
}

const found = (...ids: Array<string>) => ({
  ok: true,
  entries: ids.map((sourceId) => ({
    sourceId,
    url: `https://www.tiktok.com/@maker/video/${sourceId}`,
  })),
  reachedEnd: true,
});

const VIDEO_THEN_PHOTO = {
  ok: true,
  entries: [
    { url: "https://www.tiktok.com/@maker/video/1", mediaType: "video" },
    { url: "https://www.tiktok.com/@maker/photo/2", mediaType: "image" },
  ],
};

describe("TikTok collection walk", () => {
  const args = { knownIds: [], collectionId: COLLECTION_ID };

  it("imports only what the collection holds, whatever else the page links", async () => {
    const { result, requested } = await walk(
      `${NOTIFICATIONS}<main>${video("1")}${video("903")}</main>`,
      args,
      [
        page([item("1"), item("2")], { hasMore: true, cursor: "30" }),
        page([item("3")], { hasMore: false, cursor: "60" }),
      ],
    );
    expect(result).toMatchObject(found("1", "2", "3"));
    expect(
      requested.map(({ pathname, searchParams }) => [
        pathname,
        searchParams.get("collectionId"),
        searchParams.get("cursor"),
      ]),
    ).toEqual([
      ["/api/collection/item_list/", COLLECTION_ID, "0"],
      ["/api/collection/item_list/", COLLECTION_ID, "30"],
    ]);
  });

  it("imports photo posts at their own address", async () => {
    const { result } = await walk("", args, [
      page([item("1"), { ...item("2"), imagePost: {} }], {
        hasMore: false,
        cursor: "30",
      }),
    ]);
    expect(result).toMatchObject(VIDEO_THEN_PHOTO);
  });

  it("reads photo cards when the endpoint doesn't answer", async () => {
    const { result } = await walk(
      `<main>${video("1")}${photo("2")}</main>`,
      args,
      [{ body: "" }],
    );
    expect(result).toMatchObject(VIDEO_THEN_PHOTO);
  });

  it("stops at a page of known saves, unless the walk must reach the end", async () => {
    const replies = () => [
      page([item("1")], { hasMore: true, cursor: "30" }),
      page([item("2")], { hasMore: false, cursor: "60" }),
    ];
    const known = { ...args, knownIds: ["1"] };
    const recent = await walk("", known, replies());
    expect(recent.result).toMatchObject(found("1"));
    const full = await walk("", { ...known, earlyStop: false }, replies());
    expect(full.result).toMatchObject(found("1", "2"));
  });

  it("reads the collection's own cards when the endpoint doesn't answer", async () => {
    const { result } = await walk(
      `${NOTIFICATIONS}<main>${video("1")}${video("2")}</main>${video("904")}`,
      args,
      [{ body: "" }],
    );
    expect(result).toMatchObject(found("1", "2"));
  });

  it("reports an unavailable collection instead of importing other links", async () => {
    const { result } = await walk(
      `${NOTIFICATIONS}<main>This collection isn't available</main>`,
      args,
      [{ body: JSON.stringify({ statusCode: 100_001, hasMore: false }) }],
    );
    expect(result).toEqual({ ok: false, reason: "no_match" });
  });
});

describe("TikTok Favorites walk", () => {
  it("ignores videos linked from the notifications panel", async () => {
    const { result } = await walk(
      `${NOTIFICATIONS}<p role="tab" data-e2e="favorites-tab">Favorites</p>${video("1")}`,
      { knownIds: [], listKinds: ["saved"] },
    );
    expect(result).toMatchObject(found("1"));
  });

  it.each(["saved", "liked"] as const)(
    "imports %s photo posts",
    async (kind) => {
      const tabs = `<p role="tab">Favorites</p><p role="tab">Liked</p>`;
      const { result } = await walk(`${tabs}${video("1")}${photo("2")}`, {
        knownIds: [],
        listKinds: [kind],
      });
      expect(result).toMatchObject(VIDEO_THEN_PHOTO);
    },
  );
});
