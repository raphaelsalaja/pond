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
  let ready: () => boolean;
  const relatedSearches: Array<string> = [];

  async function open(indexes: {
    semanticSearch: boolean;
    enableClip?: boolean;
  }) {
    const ai = { enableClip: false, ...indexes };
    let prefs = PrefsSchema.parse({ ai });
    bridge.use({
      query: {
        "settings.getPrefs": () => prefs,
        "settings.setPrefs": (patch) => {
          prefs = PrefsSchema.parse(patch);
          return { ok: true, prefs };
        },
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
          const ids = await related(keywords);
          return { ids: ready() ? ids : [], ready: ready() };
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
    ready = () => true;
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

  it("never counts the last search's related Saves in the total of a longer list", async () => {
    await open({ semanticSearch: true });
    await search("kitchen");
    expect(paging.total).toBe(4);
    pages = () => page(["w1"], { total: 702, nextCursor: CURSOR });
    related = async () => ["r1"];
    commits.length = 0;
    await search("kitchens", 300);
    expect(paging.total).toBe(702);
    await wait(700);
    expect(paging.total).toBe(703);
    expect([...new Set(commits.map((at) => at.total))]).toEqual([4, 702, 703]);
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
    expect(paging.relatedSettled).toBe(false);
    expect(paging.loading).toBe(true);
    await act(async () => answers.at(-1)?.([]));
    expect(paging.settledEmpty).toBe(true);
    expect(paging.relatedSettled).toBe(true);
    expect(paging.loading).toBe(false);
  });

  it("asks again while the model loads, without holding up the words", async () => {
    ready = () => relatedSearches.length > 2;
    await open({ semanticSearch: true });
    await search("kitchen", 700);
    expect(ids()).toEqual(["w1", "w2"]);
    expect(paging.loading).toBe(false);
    await wait(2000);
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
    await wait(30_000);
    expect(relatedSearches).toHaveLength(3);
  });

  it("says there are no matches while the model loads, then shows related ones", async () => {
    let loaded = false;
    pages = () => page([]);
    ready = () => loaded;
    await open({ semanticSearch: true });
    await search("kitchen", 500);
    expect(paging.settledEmpty).toBe(true);
    expect(paging.loading).toBe(false);
    loaded = true;
    await wait(2000);
    expect(ids()).toEqual(["r1", "r2"]);
  });

  it("stops asking for a model that never loads, and for words since changed", async () => {
    ready = () => false;
    await open({ semanticSearch: true });
    await search("kitchen", 700);
    await search("garden", 60_000);
    expect(relatedSearches.filter((words) => words === "garden")).toHaveLength(
      6,
    );
    expect(relatedSearches.lastIndexOf("kitchen")).toBeLessThan(
      relatedSearches.indexOf("garden"),
    );
  });

  it("keeps the last ones up while typing, without repeating a Save", async () => {
    await open({ semanticSearch: true });
    await search("kitchen");
    pages = () => page(["w1", "r1"]);
    related = async () => ["w2"];
    await search("kitchens", 300);
    expect(ids()).toEqual(["w1", "r1", "r2"]);
    expect(paging.relatedSettled).toBe(false);
    await wait(700);
    expect(ids()).toEqual(["w1", "r1", "w2"]);
    expect(paging.relatedSettled).toBe(true);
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

  it("finds pictures when only the media index is on", async () => {
    await open({ semanticSearch: false, enableClip: true });
    await search("kitchen");
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
  });

  it("looks again when an index is turned off or on", async () => {
    await open({ semanticSearch: true, enableClip: true });
    await search("kitchen");
    expect(ids()).toEqual(["w1", "w2", "r1", "r2"]);
    related = async () => ["r1"];
    await act(() =>
      savePrefsSection("ai", { semanticSearch: true, enableClip: false }),
    );
    expect(ids()).toEqual(["w1", "w2"]);
    await wait(1000);
    expect(ids()).toEqual(["w1", "w2", "r1"]);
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
