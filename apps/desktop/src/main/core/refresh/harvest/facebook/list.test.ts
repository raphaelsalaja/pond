// @vitest-environment node

import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { HELD_HEADER } from "../../harvest-window/constants";
import type { CollectionsReply } from "../lib/collections-reply";
import type { ListHarvestArgs, ListHarvestResult } from "../list-types";
import { inlined, savedPost, savedReply } from "./fixture";
import {
  buildFacebookCollectionsExpression,
  buildFacebookListExpression,
  FACEBOOK_LIST_URL,
  facebookCollectionUrl,
} from "./list";

interface Reply {
  status?: number;
  body?: string;
  headers?: Record<string, string>;
}

interface Walk {
  args?: Partial<ListHarvestArgs>;
  html?: string;
  /** What the page itself loads the first time it scrolls. */
  scrolled?: string;
  replies?: Map<string, Reply>;
  url?: string;
}

const post = (n: number) => savedPost(`12345678901234${n}`);
const id = (n: number) => `12345678901234${n}`;

function open(html: string, url: string) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, {
    url,
    runScripts: "outside-only",
  });
  Object.assign(dom.window, {
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
  });
  return dom;
}

async function walk({
  args = {},
  html = "",
  scrolled,
  replies = new Map(),
  url = FACEBOOK_LIST_URL,
}: Walk) {
  const dom = open(html, url);
  const sent: Array<{
    cursor: string;
    lsd: string | null;
    doc: string | null;
  }> = [];
  class PageRequest extends dom.window.EventTarget {
    responseType = "";
    responseText = "";
    setRequestHeader(): void {}
    send(): void {
      this.responseText = scrolled ?? "";
      this.dispatchEvent(new dom.window.Event("load"));
    }
  }
  let asked = false;
  Object.assign(dom.window, {
    XMLHttpRequest: PageRequest,
    scrollTo: () => {
      if (asked || scrolled === undefined) return;
      asked = true;
      dom.window.eval(`
        const request = new XMLHttpRequest();
        request.setRequestHeader("x-fb-lsd", "token");
        request.send("doc_id=42&variables=" + encodeURIComponent('{"cursor":"start","count":10}'));
      `);
    },
    fetch: async (_target: string, init: RequestInit) => {
      const body = new URLSearchParams(String(init.body));
      const variables: { cursor: string } = JSON.parse(
        body.get("variables") ?? "{}",
      );
      sent.push({
        cursor: variables.cursor,
        lsd: new Headers(init.headers).get("x-fb-lsd"),
        doc: body.get("doc_id"),
      });
      const reply = replies.get(variables.cursor) ?? { status: 500 };
      const status = reply.status ?? 200;
      return {
        status,
        ok: status < 300,
        url: "",
        headers: new Headers(reply.headers),
        text: async () => reply.body ?? "",
      };
    },
  });
  const result: ListHarvestResult = await runInContext(
    buildFacebookListExpression({ knownIds: [], ...args }),
    dom.getInternalVMContext(),
  );
  return { result, sent, dom, PageRequest };
}

function ids(result: ListHarvestResult): Array<string> {
  return result.ok ? result.entries.map((entry) => entry.sourceId) : [];
}

const LONG_LIST = {
  html: inlined(savedReply([post(1)], "start")),
  scrolled: savedReply([post(2)], "a"),
};

describe("Facebook saved walk", () => {
  it("replays the page's own request until it has every save", async () => {
    const { result, sent } = await walk({
      ...LONG_LIST,
      replies: new Map([
        ["a", { body: savedReply([post(3)], "b") }],
        ["b", { body: savedReply([post(4)], null) }],
      ]),
    });
    expect(ids(result)).toEqual([id(1), id(2), id(3), id(4)]);
    expect(result).toMatchObject({ ok: true, reachedEnd: true });
    expect(sent).toEqual([
      { cursor: "a", lsd: "token", doc: "42" },
      { cursor: "b", lsd: "token", doc: "42" },
    ]);
  });

  it("never reports the list complete, since some saves can't be read", async () => {
    const { result } = await walk({ html: LONG_LIST.html });
    expect(result).toMatchObject({ ok: true, reachedEnd: true });
    expect(result).not.toHaveProperty("complete");
  });

  it("reads the rendered cards when no inlined save is recognized", async () => {
    const card = (n: number) => `<div><div>
        <img src="https://static.xx.fbcdn.net/icon.png">
        <img src="https://scontent.xx.fbcdn.net/${n}.jpg">
        <a href="/studio/posts/${id(n)}?__tn__=R"><span>Poster ${n}</span></a>
      </div></div>`;
    const { result } = await walk({
      html: `<nav><a href="/studio/posts/${id(9)}">Elsewhere</a></nav><div role="main">${card(1)}${card(2)}</div>`,
    });
    expect(result).toMatchObject({
      ok: true,
      entries: [
        {
          sourceId: id(1),
          title: "Poster 1",
          mediaUrl: "https://scontent.xx.fbcdn.net/1.jpg",
        },
        {
          sourceId: id(2),
          title: "Poster 2",
          mediaUrl: "https://scontent.xx.fbcdn.net/2.jpg",
        },
      ],
    });
  });

  it("stops after two pages of saves it already has", async () => {
    const { result, sent } = await walk({
      ...LONG_LIST,
      args: { knownIds: [id(1), id(2), id(3)] },
      replies: new Map([["a", { body: savedReply([post(3)], "b") }]]),
    });
    expect(result).toMatchObject({ ok: true, reachedEnd: true });
    expect(sent).toEqual([]);
  });

  it("continues from the stored cursor", async () => {
    const { result, sent } = await walk({
      ...LONG_LIST,
      args: { resumeCursor: "b" },
      replies: new Map([["b", { body: savedReply([post(4)], null) }]]),
    });
    expect(sent.map(({ cursor }) => cursor)).toEqual(["b"]);
    expect(ids(result)).toEqual([id(1), id(2), id(4)]);
  });

  it("starts over when the stored cursor has expired", async () => {
    const { result, sent } = await walk({
      ...LONG_LIST,
      args: { resumeCursor: "gone" },
      replies: new Map([["a", { body: savedReply([post(3)], null) }]]),
    });
    expect(sent.map(({ cursor }) => cursor)).toEqual(["gone", "a"]);
    expect(ids(result)).toEqual([id(1), id(2), id(3)]);
  });

  it("keeps its place when a later page fails", async () => {
    const { result } = await walk({
      ...LONG_LIST,
      replies: new Map([["a", { body: savedReply([post(3)], "b") }]]),
    });
    expect(result).toMatchObject({
      ok: true,
      reachedEnd: false,
      resumeCursor: "b",
    });
  });

  it.each([
    ["a 429", { status: 429 }],
    ["a limit named in a 200", { body: '{"errors":[{"code":1675004}]}' }],
  ])("backs off on %s", async (_name, reply) => {
    const { result } = await walk({
      ...LONG_LIST,
      replies: new Map([["a", reply]]),
    });
    expect(result).toEqual({ ok: false, reason: "rate_limited" });
  });

  it.each([
    ["sign_in", { body: 'for (;;);{"error":1357001}' }],
    ["held", { status: 401, headers: { [HELD_HEADER]: "1" } }],
  ])("reports %s when the session has ended", async (cause, reply) => {
    const { result } = await walk({
      ...LONG_LIST,
      replies: new Map([["a", reply]]),
    });
    expect(result).toMatchObject({
      ok: false,
      reason: "auth_required",
      failure: { stage: "list_request", cause },
    });
  });

  it("asks for sign-in on the login page", async () => {
    const { result } = await walk({ url: "https://www.facebook.com/login/" });
    expect(result).toMatchObject({ ok: false, reason: "auth_required" });
  });

  it("puts the page's request methods back", async () => {
    const { PageRequest } = await walk(LONG_LIST);
    expect(PageRequest.prototype.send.name).toBe("send");
    expect(PageRequest.prototype.setRequestHeader.name).toBe(
      "setRequestHeader",
    );
  });
});

describe("Facebook collections", () => {
  async function list(html: string, url = FACEBOOK_LIST_URL) {
    const dom = open(html, url);
    const reply: CollectionsReply = await runInContext(
      buildFacebookCollectionsExpression(),
      dom.getInternalVMContext(),
    );
    return reply;
  }

  it("lists each collection once by its name", async () => {
    const link = `<a href="/saved/?list_id=123&amp;referrer=NAV"><div><span>Posters</span></div><span>Only me</span></a>`;
    expect(
      await list(`${link}${link}<a href="/saved/?list_id=456">Type</a>`),
    ).toEqual({
      ok: true,
      collections: [
        { id: "123", name: "Posters", count: null },
        { id: "456", name: "Type", count: null },
      ],
    });
  });

  it("lists none when you have made none", async () => {
    expect(await list("")).toEqual({ ok: true, collections: [] });
  });

  it("asks for sign-in on the login page", async () => {
    expect(await list("", "https://www.facebook.com/login/")).toEqual({
      ok: false,
      reason: "auth_required",
    });
  });

  it("opens a collection by its id", () => {
    expect(facebookCollectionUrl("123")).toBe(
      "https://www.facebook.com/saved/?list_id=123",
    );
  });
});
