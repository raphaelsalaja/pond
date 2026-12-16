import { PrefsSchema } from "@pond/schema";
import { LibraryQueryRequestSchema } from "@shared/library-query";
import type { LibraryQueryPage } from "@shared/library-query";
import { RouterContextProvider } from "@tanstack/react-router";
import { act, useLayoutEffect } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { openLibraryAt } from "@/app/test/library-router";
import type { LibraryTestRouter } from "@/app/test/library-router";
import { normalise } from "@/features/saves";
import { pool } from "@/features/saves/pool";
import { savePrefsSection } from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { restoreDefaults, setSearchDraft } from "../state/view-store";
import { useNarrowedSaves } from "./use-narrowed-saves";

type Paging = ReturnType<typeof useNarrowedSaves>;

const ROWS_MS = 60;
const SaveIdsSchema = z.object({ ids: z.array(z.string()) });
const delay = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

let paging: Paging;
/** Every commit, for what must never be on screen even briefly. */
const commits: Array<Pick<Paging, "hasMore" | "filtered" | "total">> = [];

function Probe() {
  const current = useNarrowedSaves("library", "");
  useLayoutEffect(() => {
    paging = current;
    commits.push(current);
  });
  return null;
}

const ids = () => paging.filtered.map((save) => save.id);

const row = (id: string) =>
  wireSave({
    id,
    source: "web",
    sourceId: id,
    url: `https://fixture.test/${id}`,
    title: id,
    files: [],
  });

async function wait(ms: number) {
  /** React only re-renders when act ends, and each render sets the next timer. */
  for (let passed = 0; passed < ms; passed += 50) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(50);
    });
  }
}

async function search(text: string, ms = 1000) {
  await act(async () => setSearchDraft(text));
  await wait(ms);
}

function page(
  ids: Array<string>,
  patch: Partial<LibraryQueryPage> = {},
): LibraryQueryPage {
  return {
    ids,
    total: ids.length,
    revision: 1,
    libraryId: "library",
    nextCursor: null,
    ...patch,
  };
}

const CURSOR = {
  value: 1,
  id: "w1",
  libraryId: "library",
  sortSignature: "savedAt:desc",
};

describe("related Saves in the Library search", () => {
  let host: HTMLDivElement;
  let root: Root;
  let router: LibraryTestRouter;
  let pages: (keywords: string, paged: boolean) => LibraryQueryPage;
  let related: (keywords: string) => Promise<Array<string>>;
  const relatedSearches: Array<string> = [];

  async function open(ai: { semanticSearch: boolean }) {
    const base = PrefsSchema.parse({});
    const prefs = { ...base, ai: { ...base.ai, ...ai } };
    bridge.use({
      query: {
        "settings.getPrefs": () => prefs,
        "settings.setPrefs": () => ({ ok: true, prefs }),
        "saves.queryPage": async (input) => {
          const request = LibraryQueryRequestSchema.parse(input);
          /** Later pages take long enough for a render between asking and landing. */
          if (request.cursor) await delay(ROWS_MS);
          return pages(request.keywords ?? "", Boolean(request.cursor));
        },
        "saves.queryIds": () => ({
          ids: ["w1", "w2"],
          revision: 1,
          libraryId: "library",
        }),
        "saves.queryRelated": async (input) => {
          const { keywords = "" } = LibraryQueryRequestSchema.parse(input);
          relatedSearches.push(keywords);
          return { ids: await related(keywords) };
        },
        "saves.getMany": async (input) => {
          const { ids } = SaveIdsSchema.parse(input);
          await delay(ROWS_MS);
          return ids.map(row);
        },
      },
    });
    /** Prefs outlive a test, so each one states its own. */
    await savePrefsSection("ai", ai);
    await act(async () =>
      root.render(
        <RouterContextProvider router={router}>
          <Probe />
        </RouterContextProvider>,
      ),
    );
    await wait(50);
  }

  beforeEach(async () => {
    relatedSearches.length = 0;
    commits.length = 0;
    pages = (keywords) => (keywords ? page(["w1", "w2"]) : page([]));
    related = async () => ["r1", "r2"];
    for (const id of ["w1", "w2", "r1", "r2"]) {
      const save = normalise(row(id));
      if (!save) throw new Error("Invalid fixture");
      pool.upsert(save);
    }
    router = await openLibraryAt("/");
    restoreDefaults();
    vi.useFakeTimers();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.useRealTimers();
    host.remove();
    restoreDefaults();
    pool.clear();
  });

  it("lists them after the words, and counts and selects them too", async () => {
    await open({ semanticSearch: true });
    await search("kitchen", 300);
    expect(ids()).toEqual(["w1", "w2"]);
    expect(relatedSearches).toEqual([]);
    await wait(400);
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
    expect(paging.relatedCount).toBe(2);
    expect(paging.total).toBe(4);
    expect(await paging.allIds()).toEqual(["w1", "w2", "r1", "r2"]);
  });

  it("waits for the last page of words, so none arrives above them", async () => {
    pages = (keywords, paged) =>
      !keywords
        ? page([])
        : paged
          ? page(["w2"], { total: 2 })
          : page(["w1"], { total: 2, nextCursor: CURSOR });
    await open({ semanticSearch: true });
    await search("kitchen");
    expect(ids()).toEqual(["w1"]);
    expect(paging.total).toBe(4);
    await act(async () => void paging.loadMore());
    await wait(1000);
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
  });

  it("has the related rows ready when the last page of words lands", async () => {
    pool.clear();
    pages = (keywords, paged) =>
      !keywords
        ? page([])
        : paged
          ? page(["w2"], { total: 2 })
          : page(["w1"], { total: 2, nextCursor: CURSOR });
    await open({ semanticSearch: true });
    await search("kitchen");
    commits.length = 0;
    await act(async () => void paging.loadMore());
    await wait(1000);
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
    /** Nothing keeps room once every page is in, so a missing row would shrink the list under a jump to its end. */
    expect(
      commits.filter((at) => !at.hasMore && at.filtered.length < at.total),
    ).toEqual([]);
  });

  it("searches once for the same words, however many pages follow", async () => {
    pages = (keywords, paged) =>
      !keywords
        ? page([])
        : paged
          ? page(["w2"], { total: 2 })
          : page(["w1"], { total: 2, nextCursor: CURSOR });
    await open({ semanticSearch: true });
    await search("kitchen");
    await act(async () => void paging.loadMore());
    await wait(1000);
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
    expect(relatedSearches).toEqual(["kitchen"]);
  });

  it("says there are no matches only once it has looked for related ones", async () => {
    const answers: Array<(ids: Array<string>) => void> = [];
    pages = () => page([]);
    related = () =>
      new Promise((resolve) => {
        answers.push(resolve);
      });
    await open({ semanticSearch: true });
    await search("kitchen");
    expect(paging.settledEmpty).toBe(false);
    expect(paging.loading).toBe(true);
    await act(async () => answers.at(-1)?.([]));
    expect(paging.settledEmpty).toBe(true);
    expect(paging.loading).toBe(false);
  });

  it("keeps the last ones up while typing, without repeating a Save", async () => {
    await open({ semanticSearch: true });
    await search("kitchen");
    pages = () => page(["w1", "r1"]);
    related = async () => ["w2"];
    await search("kitchens", 300);
    expect(ids()).toEqual(["w1", "r1", "r2"]);
    await wait(700);
    expect(ids()).toEqual(["w1", "r1", "w2"]);
  });

  it("drops an answer for words since changed", async () => {
    const answers = new Map<string, (ids: Array<string>) => void>();
    related = (keywords) =>
      new Promise((resolve) => {
        answers.set(keywords, resolve);
      });
    await open({ semanticSearch: true });
    await search("kitchen");
    await search("garden");
    await act(async () => answers.get("garden")?.(["r2"]));
    await act(async () => answers.get("kitchen")?.(["r1"]));
    expect(ids()).toEqual(["w1", "w2", "r2"]);
  });

  it("shows only words when the text index is off", async () => {
    await open({ semanticSearch: false });
    await search("kitchen", 3000);
    expect(ids()).toEqual(["w1", "w2"]);
    expect(relatedSearches).toEqual([]);
    expect(await paging.allIds()).toEqual(["w1", "w2"]);
  });

  it("still shows the words when the related search fails", async () => {
    related = async () => {
      throw new Error("model unavailable");
    };
    await open({ semanticSearch: true });
    await search("kitchen");
    expect(ids()).toEqual(["w1", "w2"]);
    expect(paging.error).toBeNull();
    expect(paging.total).toBe(2);
  });
});
