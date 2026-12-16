// @vitest-environment node

import { runInContext } from "node:vm";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { HELD_HEADER } from "../../harvest-window/constants";
import type { ListHarvestArgs, ListHarvestResult } from "../list-types";
import {
  clusterReply,
  POST_ID,
  renderedResult,
  SAVED_QUERY,
  savedPost,
} from "./fixture";
import { buildLinkedInListExpression, LINKEDIN_LIST_URL } from "./list";

interface Reply {
  status: number;
  body?: object;
  /** Where LinkedIn redirected the request. */
  landed?: string;
  headers?: Record<string, string>;
}

interface Walk {
  args?: Partial<ListHarvestArgs>;
  replies?: Map<string, Reply>;
  resources?: Array<string>;
  html?: string;
  url?: string;
}

function page(ids: Array<string>, start: number, total: number): Reply {
  const reply = clusterReply(ids.map(savedPost), { start, count: 10, total });
  return { status: 200, body: reply };
}

function postIds(prefix: string, count: number): Array<string> {
  return Array.from({ length: count }, (_, i) => `${prefix}${100 + i}`);
}

async function walk({
  args = {},
  replies = new Map(),
  resources = [SAVED_QUERY],
  html = "",
  url = LINKEDIN_LIST_URL,
}: Walk) {
  const dom = new JSDOM(`<!doctype html><body>${html}</body>`, {
    url,
    runScripts: "outside-only",
  });
  dom.window.document.cookie = 'JSESSIONID="ajax:5551234"';
  let presses = 0;
  dom.window.document.addEventListener("click", () => {
    presses += 1;
  });
  const requested: Array<string> = [];
  const tokens: Array<string> = [];
  Object.defineProperty(dom.window, "performance", {
    configurable: true,
    value: {
      getEntriesByType: () =>
        resources.map((name) => ({ name: new URL(name, url).toString() })),
    },
  });
  Object.assign(dom.window, {
    setTimeout: (fn: () => void) => setTimeout(fn, 0),
    fetch: async (target: string, init?: RequestInit) => {
      const start = /start(?::|%3A)(\d+)/.exec(target)?.[1] ?? "";
      requested.push(start);
      tokens.push(new Headers(init?.headers).get("csrf-token") ?? "");
      const reply = replies.get(start) ?? { status: 404 };
      return {
        status: reply.status,
        ok: reply.status >= 200 && reply.status < 300,
        url: reply.landed ?? "",
        headers: new Headers(reply.headers),
        json: async () => reply.body ?? {},
      };
    },
  });
  const result: ListHarvestResult = await runInContext(
    buildLinkedInListExpression({ knownIds: [], ...args }),
    dom.getInternalVMContext(),
  );
  return { result, requested, tokens, pressed: () => presses };
}

function ids(result: ListHarvestResult): Array<string> {
  return result.ok ? result.entries.map((entry) => entry.sourceId) : [];
}

describe("LinkedIn saved posts walk", () => {
  it("replays the page's own query until it has every saved post", async () => {
    const first = postIds("72123456789012345", 10);
    const { result, requested, tokens } = await walk({
      replies: new Map([
        ["0", page(first, 0, 11)],
        ["10", page([POST_ID], 10, 11)],
      ]),
    });
    expect(requested).toEqual(["0", "10"]);
    expect(tokens).toEqual(["ajax:5551234", "ajax:5551234"]);
    expect(ids(result)).toHaveLength(11);
    expect(result).toMatchObject({
      ok: true,
      reachedEnd: true,
      complete: true,
    });
  });

  it("stops after two pages of posts it already has", async () => {
    const pageOne = postIds("72123456789012345", 10);
    const pageTwo = postIds("72123456789012346", 10);
    const { result, requested } = await walk({
      args: { knownIds: [...pageOne, ...pageTwo] },
      replies: new Map([
        ["0", page(pageOne, 0, 1000)],
        ["10", page(pageTwo, 10, 1000)],
        ["20", page([POST_ID], 20, 1000)],
      ]),
    });
    expect(requested).toEqual(["0", "10"]);
    expect(result).toMatchObject({ ok: true, reachedEnd: true });
    expect(result.ok && result.complete).toBeFalsy();
  });

  it("resumes at the offset a timed-out run stopped on", async () => {
    const { result, requested } = await walk({
      args: { resumeCursor: "40" },
      replies: new Map([["40", page([POST_ID], 40, 41)]]),
    });
    expect(requested).toEqual(["40"]);
    expect(ids(result)).toEqual([POST_ID]);
    expect(result.ok && result.complete).toBeFalsy();
  });

  it.each<[string, Reply, object]>([
    [
      "LinkedIn flags the session",
      { status: 999 },
      { error: "checkpoint", failure: { cause: "checkpoint", status: 999 } },
    ],
    [
      "the list request redirects to a checkpoint",
      {
        status: 200,
        landed: "https://www.linkedin.com/checkpoint/challenge/A",
      },
      { error: "checkpoint", failure: { cause: "checkpoint", status: 200 } },
    ],
    [
      "the list request redirects to sign-in",
      { status: 200, landed: "https://www.linkedin.com/uas/login?session=A" },
      { failure: { cause: "sign_in", status: 200 } },
    ],
    [
      "LinkedIn no longer knows the session",
      { status: 401 },
      { failure: { cause: "sign_in", status: 401 } },
    ],
    [
      "LinkedIn refuses the list on a signed-in page",
      { status: 403 },
      { failure: { cause: "refused", status: 403 } },
    ],
    [
      "Pond holds the request back itself",
      { status: 401, headers: { [HELD_HEADER]: "1" } },
      { failure: { cause: "held", status: 401 } },
    ],
  ])("says why it stopped when %s", async (_name, reply, expected) => {
    const { result, requested } = await walk({
      replies: new Map([["0", reply]]),
    });
    expect(requested).toEqual(["0"]);
    expect(result).toMatchObject({
      ok: false,
      reason: "auth_required",
      ...expected,
    });
    expect(result).toHaveProperty("failure.stage", "list_request");
    expect(JSON.stringify(result)).not.toContain("linkedin.com");
  });

  it.each([
    ["refuses the list", 403, "refused"],
    ["no longer takes the session", 401, "sign_in"],
  ])(
    "reads the posts the page shows when LinkedIn %s",
    async (_name, status, cause) => {
      const { result, requested, pressed } = await walk({
        replies: new Map([["0", { status }]]),
        html: `<ul>${renderedResult(POST_ID)}</ul><button>Show more results</button>`,
      });
      expect(requested).toEqual(["0"]);
      expect(pressed()).toBe(0);
      expect(ids(result)).toEqual([POST_ID]);
      expect(result).toMatchObject({
        ok: true,
        reachedEnd: false,
        failure: { stage: "list_request", cause, status },
      });
      expect(result).not.toHaveProperty("complete");
      expect(result).not.toHaveProperty("resumeCursor");
    },
  );

  it("keeps the pages it read when LinkedIn refuses the next one", async () => {
    const first = postIds("72123456789012345", 10);
    const { result } = await walk({
      replies: new Map([
        ["0", page(first, 0, 30)],
        ["10", { status: 403 }],
      ]),
    });
    expect(ids(result)).toEqual(first);
    expect(result).toMatchObject({
      ok: true,
      reachedEnd: false,
      resumeCursor: "10",
      failure: { cause: "refused", status: 403 },
    });
  });

  it.each<[string, Reply]>([
    ["LinkedIn flags the session", { status: 999 }],
    [
      "Pond holds the request back",
      { status: 401, headers: { [HELD_HEADER]: "1" } },
    ],
  ])("leaves the page's posts alone when %s", async (_name, reply) => {
    const { result } = await walk({
      replies: new Map([["0", reply]]),
      html: `<ul>${renderedResult(POST_ID)}</ul>`,
    });
    expect(result.ok).toBe(false);
  });

  it("says the page itself asked for sign-in", async () => {
    const { result, requested } = await walk({
      url: "https://www.linkedin.com/authwall?trk=A",
    });
    expect(requested).toEqual([]);
    expect(result).toEqual({
      ok: false,
      reason: "auth_required",
      failure: { stage: "page_read", cause: "sign_in" },
    });
  });

  it("hard-stops when the page lands on a checkpoint", async () => {
    const { result, requested } = await walk({
      url: "https://www.linkedin.com/checkpoint/challenge/AgF",
    });
    expect(requested).toEqual([]);
    expect(result).toMatchObject({ ok: false, error: "checkpoint" });
  });

  it("reads the rendered list when the query can't be found", async () => {
    const { result, requested } = await walk({
      resources: [],
      html: `<ul>${renderedResult(POST_ID)}</ul>`,
    });
    expect(requested).toEqual([]);
    expect(result.ok && result.complete).toBeFalsy();
    expect(result.ok && result.entries).toEqual([
      {
        sourceId: POST_ID,
        url: `https://www.linkedin.com/feed/update/urn:li:activity:${POST_ID}/`,
        listKinds: ["saved"],
        title: "Shipping our new design system today.",
        description:
          "Shipping our new design system today.\nHere's what we learned.",
        author: "Jane Doe",
        mediaUrl:
          "https://media.licdn.com/dms/image/v2/D4E22AQ/feedshare-shrink_800/0",
        mediaUrls: [
          {
            url: "https://media.licdn.com/dms/image/v2/D4E22AQ/feedshare-shrink_800/0",
            type: "image",
          },
        ],
        mediaType: "image",
      },
    ]);
  });
});
