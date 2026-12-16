import { EMPTY_QUERY } from "@pond/schema/filters";
import type { LibraryQueryPage } from "@shared/library-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createQuerySession } from "./query-session";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
function page(ids: Array<string>, more = false): LibraryQueryPage {
  return {
    ids,
    total: 4,
    revision: 1,
    libraryId: "library",
    nextCursor: more
      ? { id: ids.at(-1) ?? "", value: 1, libraryId: "library", revision: 1 }
      : null,
  };
}
afterEach(() => {
  vi.useRealTimers();
});

describe("query session", () => {
  it("discards an older reply after the user changes scope", async () => {
    const first = deferred<LibraryQueryPage>();
    let calls = 0;
    const hydrated: Array<Array<string>> = [];
    const session = createQuerySession(
      {
        page: async () => (++calls === 1 ? first.promise : page(["new"])),
        ids: async () => ({ ids: [] }),
        refresh: async (ids) => {
          hydrated.push([...ids]);
        },
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY, keywords: "old" });
    const old = session.load();
    session.setRequest({ query: EMPTY_QUERY, keywords: "new" });
    await session.load();
    first.resolve(page(["old"]));
    await old;
    expect(session.snapshot().page?.ids).toEqual(["new"]);
    expect(hydrated).toEqual([["new"]]);
  });
  it("reloads every loaded row in one request", async () => {
    const library = Array.from({ length: 1200 }, (_, index) => `save-${index}`);
    const requests: Array<{ limit?: number; from: string | undefined }> = [];
    const session = createQuerySession(
      {
        page: async ({ limit, cursor }) => {
          requests.push({ limit, from: cursor?.id });
          const start = cursor ? library.indexOf(cursor.id) + 1 : 0;
          const end = start + (limit ?? 250);
          return page(library.slice(start, end), end < library.length);
        },
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    await session.load(true, 500);
    requests.length = 0;
    library.unshift("new");
    await session.reload();
    expect(requests).toEqual([{ limit: 750, from: undefined }]);
    expect(session.snapshot().page?.ids).toEqual(library.slice(0, 750));
  });
  it("refreshes a long list in steps and stops when the scope changes", async () => {
    const ids = Array.from({ length: 1200 }, (_, index) => `save-${index}`);
    const steps: Array<number> = [];
    let gate = deferred<void>();
    const session = createQuerySession(
      {
        page: async () => page(ids),
        ids: async () => ({ ids: [] }),
        refresh: async (rows) => {
          steps.push(rows.length);
          await gate.promise;
        },
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    gate.resolve();
    await vi.waitFor(() => expect(steps).toEqual([250, 250, 250, 250, 200]));

    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 60_000 });
    steps.length = 0;
    gate = deferred<void>();
    await session.load();
    session.setRequest({ query: EMPTY_QUERY, keywords: "other" });
    gate.resolve();
    await gate.promise;
    await Promise.resolve();
    expect(steps).toEqual([250]);
  });
  it("refreshes a row again only once a minute has passed", async () => {
    const start = Date.now();
    vi.useFakeTimers({ toFake: ["Date"], now: start });
    const refreshed: Array<ReadonlyArray<string>> = [];
    const session = createQuerySession(
      {
        page: async () => page(["fetched", "held"]),
        ids: async () => ({ ids: [] }),
        refresh: async (rows) => {
          refreshed.push(rows);
        },
        ensure: async () => (refreshed.length === 0 ? ["fetched"] : []),
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    await vi.waitFor(() => expect(refreshed).toEqual([["held"]]));

    vi.setSystemTime(start + 59_000);
    await session.load();
    expect(refreshed).toEqual([["held"]]);

    vi.setSystemTime(start + 60_000);
    await session.load();
    await vi.waitFor(() =>
      expect(refreshed).toEqual([["held"], ["fetched", "held"]]),
    );
  });
  it("waits for the app to be idle between refresh steps", async () => {
    const ids = Array.from({ length: 600 }, (_, index) => `save-${index}`);
    const steps: Array<number> = [];
    const waiting = deferred<void>();
    const idle = deferred<void>();
    const session = createQuerySession(
      {
        page: async () => page(ids),
        ids: async () => ({ ids: [] }),
        refresh: async (rows) => {
          steps.push(rows.length);
        },
        ensure: async () => [],
        idle: () => {
          waiting.resolve();
          return idle.promise;
        },
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    await waiting.promise;
    expect(steps).toEqual([250]);
    idle.resolve();
    await vi.waitFor(() => expect(steps).toEqual([250, 250, 100]));
  });
  it("asks for a larger page when the caller sets one", async () => {
    const limits: Array<number | undefined> = [];
    const session = createQuerySession(
      {
        page: async ({ limit }) => {
          limits.push(limit);
          return page([`save-${limits.length}`], true);
        },
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    await session.load(true, 500);
    await session.load(true);
    expect(limits).toEqual([undefined, 500, undefined]);
  });
  it("does not apply Select All from an abandoned query", async () => {
    const response = deferred<{ ids: Array<string> }>();
    const session = createQuerySession(
      {
        page: async () => page([]),
        ids: () => response.promise,
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY, keywords: "one" });
    const selection = session.allIds();
    session.setRequest({ query: EMPTY_QUERY, keywords: "two" });
    response.resolve({ ids: ["one"] });
    expect(await selection).toBeNull();
  });
  it("keeps the current results while only the keywords change", async () => {
    const session = createQuerySession(
      {
        page: async (request) =>
          page(request.keywords ? ["match"] : ["a", "b"]),
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    session.setRequest({ query: EMPTY_QUERY, keywords: "fall" });
    expect(session.snapshot()).toMatchObject({
      loading: true,
      page: { ids: ["a", "b"] },
    });
    await session.load();
    expect(session.snapshot().page?.ids).toEqual(["match"]);
  });
  it("clears the results when the scope changes", async () => {
    const session = createQuerySession(
      {
        page: async () => page(["a"]),
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    session.setRequest({ query: EMPTY_QUERY, scope: { deletedOnly: true } });
    expect(session.snapshot().page).toBeNull();
  });
  it("reports a retype only when the keywords alone change", () => {
    const session = createQuerySession(
      {
        page: async () => page(["a"]),
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    expect(session.setRequest({ query: EMPTY_QUERY })).toBe(false);
    expect(session.setRequest({ query: EMPTY_QUERY, keywords: "fall" })).toBe(
      true,
    );
    expect(
      session.setRequest({
        query: EMPTY_QUERY,
        keywords: "fall",
        scope: { deletedOnly: true },
      }),
    ).toBe(false);
  });
  it("does not stretch a new search to the previous result count", async () => {
    let calls = 0;
    const session = createQuerySession(
      {
        page: async () => {
          calls++;
          return calls === 1 ? page(["a", "b", "c"]) : page(["x"], true);
        },
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    session.setRequest({ query: EMPTY_QUERY, keywords: "x" });
    await session.load();
    expect(calls).toBe(2);
    expect(session.snapshot().page?.ids).toEqual(["x"]);
  });
  it("keeps the same page when a reload returns identical results", async () => {
    let next = page(["a", "b"]);
    const session = createQuerySession(
      {
        page: async () => structuredClone(next),
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    const first = session.snapshot().page;
    await session.load();
    expect(session.snapshot().page).toBe(first);
    next = page(["b", "a"]);
    await session.load();
    expect(session.snapshot().page?.ids).toEqual(["b", "a"]);
  });
  it("surfaces a failed search instead of claiming there are no matches", async () => {
    const session = createQuerySession(
      {
        page: async () => {
          throw new Error("invalid query");
        },
        ids: async () => ({ ids: [] }),
        refresh: async () => {},
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    expect(session.snapshot()).toMatchObject({
      loading: false,
      error: "Couldn't complete the search. Try again.",
      page: null,
    });
  });
  it("reloads after sync actions without reloading rows the pool already holds", async () => {
    const refreshed: Array<Array<string>> = [];
    const ensured: Array<Array<string>> = [];
    const states: Array<boolean> = [];
    let next = page(["a", "b"]);
    const session = createQuerySession(
      {
        page: async () => next,
        ids: async () => ({ ids: [] }),
        refresh: async (ids) => {
          refreshed.push([...ids]);
        },
        idle: async () => {},
        ensure: async (ids) => {
          ensured.push([...ids]);
          return [];
        },
      },
      (state) => states.push(state.loading),
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    states.length = 0;
    next = page(["c", "a", "b"]);
    await session.reload();
    expect(session.snapshot().page?.ids).toEqual(["c", "a", "b"]);
    expect(refreshed).toEqual([["a", "b"]]);
    expect(ensured).toEqual([
      ["a", "b"],
      ["c", "a", "b"],
    ]);
    expect(states).toEqual([false]);
  });
  it("refreshes only the rows it did not just load", async () => {
    const refreshed: Array<Array<string>> = [];
    const held = new Set(["b"]);
    const session = createQuerySession(
      {
        page: async ({ cursor }) =>
          cursor ? page(["c", "d"]) : page(["a", "b"], true),
        ids: async () => ({ ids: [] }),
        refresh: async (ids) => {
          refreshed.push([...ids]);
        },
        idle: async () => {},
        ensure: async (ids) => {
          const missing = ids.filter((id) => !held.has(id));
          for (const id of missing) held.add(id);
          return missing;
        },
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    await session.load(true);
    expect(refreshed).toEqual([["b"]]);
    expect(session.snapshot().page?.ids).toEqual(["a", "b", "c", "d"]);
  });
  it("shows a new scope's results without waiting for its rows to refresh", async () => {
    const refresh = deferred<void>();
    const session = createQuerySession(
      {
        page: async () => page(["a", "b"]),
        ids: async () => ({ ids: [] }),
        refresh: () => refresh.promise,
        ensure: async () => [],
        idle: async () => {},
      },
      () => {},
    );
    session.setRequest({ query: EMPTY_QUERY });
    await session.load();
    expect(session.snapshot()).toMatchObject({
      loading: false,
      page: { ids: ["a", "b"] },
    });
    refresh.resolve();
  });
});
