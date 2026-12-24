/** @vitest-environment jsdom */

import type { SavedPostsPageResult } from "@pond/schema/saved-posts";
import { beforeEach, expect, it } from "vitest";
import { isSavedPostsUrl, walkSavedPosts } from "./saved-posts";
import type { SavedPostsPageInput } from "./saved-posts";

const ORIGIN = "https://www.linkedin.com";
const QUERY =
  "/voyager/api/graphql?variables=(start:0,origin:OTHER,query:(flagshipSearchIntent:SEARCH_MY_ITEMS_SAVED_POSTS))&queryId=voyagerSearchDashClusters.0123";

const VIEWER = { included: [{ publicIdentifier: "janedoe" }] };

type Page = Extract<SavedPostsPageResult, { ok: true }>;

function taken(next: number | null, extra: Partial<Page> = {}): Page {
  return { ok: true, count: 10, added: 10, known: false, next, ...extra };
}

/** LinkedIn and Pond, each answering in order. */
async function walk({
  statuses = [],
  results = [],
  resources = [QUERY],
}: {
  statuses?: Array<number>;
  results?: Array<SavedPostsPageResult | null>;
  resources?: Array<string>;
}) {
  const requested: Array<string> = [];
  const tokens = new Set<string | null>();
  const sent: Array<SavedPostsPageInput> = [];
  const outcome = await walkSavedPosts({
    document,
    origin: ORIGIN,
    resources: () => [...resources],
    sleep: async () => {},
    fetch: async (url, init) => {
      tokens.add(new Headers(init.headers).get("csrf-token"));
      if (url.endsWith("/voyager/api/me")) {
        return Response.json(VIEWER);
      }
      requested.push(/start:(\d+)/.exec(url)?.[1] ?? "");
      const status = statuses[requested.length - 1] ?? 200;
      const res = Response.json({ page: requested.length });
      Object.defineProperty(res, "status", { value: status });
      Object.defineProperty(res, "ok", { value: status === 200 });
      return res;
    },
    send: async (page) => {
      sent.push(page);
      return results[sent.length - 1] ?? null;
    },
  });
  return { outcome, requested, sent, tokens: [...tokens] };
}

beforeEach(() => {
  document.body.innerHTML = "";
  document.cookie = 'JSESSIONID="ajax:5551234"';
});

it("hands every page to Pond until the list ends", async () => {
  const { outcome, requested, sent, tokens } = await walk({
    results: [taken(10), taken(null, { added: 3 })],
  });
  expect(outcome).toEqual({ added: 13, stop: "end" });
  expect(requested).toEqual(["0", "10"]);
  expect(tokens).toEqual(["ajax:5551234"]);
  expect(sent).toEqual([
    { viewer: VIEWER, start: 0, added: 0, reply: { page: 1 } },
    { viewer: VIEWER, start: 10, added: 10, reply: { page: 2 } },
  ]);
});

it("finds the request LinkedIn inlined in the page", async () => {
  document.body.innerHTML = `<code>{"request":"${QUERY}"}</code>`;
  const { requested } = await walk({ resources: [], results: [taken(null)] });
  expect(requested).toEqual(["0"]);
});

it("stops after two pages Pond already has", async () => {
  const known = { added: 0, known: true };
  const { outcome, requested } = await walk({
    results: [taken(10, known), taken(20, known), taken(30, known)],
  });
  expect(outcome).toEqual({ added: 0, stop: "end" });
  expect(requested).toHaveLength(2);
});

it.each([
  [401, "refused"],
  [403, "refused"],
  [999, "refused"],
  [429, "rate_limited"],
  [500, "failed"],
])("stops asking when LinkedIn answers %i", async (status, stop) => {
  const { outcome, requested } = await walk({
    statuses: [200, status],
    results: [taken(10), taken(20)],
  });
  expect(outcome).toEqual({ added: 10, stop });
  expect(requested).toHaveLength(2);
});

it("stops when Pond can't take a page", async () => {
  const { outcome, requested } = await walk({ results: [null] });
  expect(outcome).toBeNull();
  expect(requested).toHaveLength(1);
});

it("says when the page has no list to read", async () => {
  expect((await walk({ resources: [] })).outcome).toEqual({
    added: 0,
    stop: "no_list",
  });
  const empty = taken(null, { count: 0, added: 0 });
  expect((await walk({ results: [empty] })).outcome?.stop).toBe("no_list");
  const seen = taken(null, { added: 0 });
  expect((await walk({ results: [seen] })).outcome?.stop).toBe("end");
});

it("offers the import only on LinkedIn's saved posts", () => {
  expect(isSavedPostsUrl(`${ORIGIN}/my-items/saved-posts/`)).toBe(true);
  expect(isSavedPostsUrl(`${ORIGIN}/my-items/saved-jobs/`)).toBe(false);
  expect(isSavedPostsUrl("https://example.com/my-items/saved-posts/")).toBe(
    false,
  );
  expect(isSavedPostsUrl(undefined)).toBe(false);
});
