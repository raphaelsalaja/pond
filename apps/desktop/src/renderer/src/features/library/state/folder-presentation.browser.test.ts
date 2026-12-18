import { PrefsSchema } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { customOrder } from "@shared/custom-order";
import type { QueryInput } from "@shared/query-contracts";
import type { WirePrefsPatch } from "@shared/wire";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPrefsSnapshot,
  loadPrefs,
  subscribePrefsSnapshot,
} from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { saveFolderPresentation } from "./folder-presentation";
import { sortFolder } from "./folder-sort";
import {
  activateFolderPresentation,
  applyLocationView,
  currentSort,
  getViewState,
  setLayout,
  setSort,
  setZoom,
} from "./view-store";

type FolderViewsPatch = WirePrefsPatch["folderViews"];

const arranged = { sortKey: "manual", manualOrder: ["two", "one"] };

const prefsListener = () =>
  vi.mocked(window.pond.onPrefsChanged).mock.calls[0]?.[0];

/** The prefs store subscribes once per page, often while modules load, and the bridge forgets listeners between tests, so its listener is kept here. */
let deliver = prefsListener();

const open = (id: string) =>
  activateFolderPresentation(id, getPrefsSnapshot()?.folderViews[id]);

describe("folder view settings", () => {
  let stored: Prefs;
  let hold: Promise<void> | null = null;
  let stopFollowing: (() => void) | undefined;
  const writes: Array<FolderViewsPatch> = [];
  const listed: Array<QueryInput<"saves.queryIds">> = [];

  /** Main merges each folder's fields, so the fake does too. */
  const merge = (patch: FolderViewsPatch = {}) => {
    const changed = Object.entries(patch).map(
      ([id, view]) => [id, { ...stored.folderViews[id], ...view }] as const,
    );
    stored = PrefsSchema.parse({
      ...stored,
      folderViews: { ...stored.folderViews, ...Object.fromEntries(changed) },
    });
    deliver?.(stored);
  };

  beforeEach(async () => {
    localStorage.clear();
    writes.length = 0;
    listed.length = 0;
    hold = null;
    stored = PrefsSchema.parse({ folderViews: { a: { zoom: 130 } } });
    bridge.use({
      query: {
        "settings.getPrefs": () => stored,
        "saves.queryIds": (request) => {
          listed.push(request);
          return { ids: ["three", "one", "two"], libraryId: "l", revision: 1 };
        },
        "settings.setPrefs": async (patch) => {
          writes.push(patch?.folderViews);
          await hold;
          merge(patch?.folderViews);
          return { ok: true, prefs: stored };
        },
      },
    });
    await loadPrefs();
    deliver ??= prefsListener();
    deliver?.(stored);
    /** The grid does this on every render that sees new folder settings. */
    stopFollowing = subscribePrefsSnapshot(() => {
      const id = getViewState().presentationFolderId;
      if (id) open(id);
    });
  });

  afterEach(async () => {
    /** Writes run in order, so once this one lands no earlier one is still pending. */
    await saveFolderPresentation("last", {});
    stopFollowing?.();
    activateFolderPresentation(null);
    localStorage.clear();
  });

  it("saves only the setting that changed", async () => {
    open("a");
    setZoom(200);
    await vi.waitFor(() => expect(writes).toEqual([{ a: { zoom: 200 } }]));
    setSort({ key: "title", dir: "asc" });
    await vi.waitFor(() =>
      expect(writes.at(-1)).toEqual({
        a: { sortKey: "title", sortDir: "asc" },
      }),
    );
  });

  it("shows settings the open folder got on another Mac", () => {
    open("a");
    merge({ a: { ...arranged, layout: "list" } });

    expect(getViewState()).toMatchObject({ sortKey: "manual", layout: "list" });
  });

  it("holds the latest zoom while earlier ones are still saving", async () => {
    const gate = Promise.withResolvers<void>();
    hold = gate.promise;
    open("a");
    setZoom(160);
    setZoom(200);
    const seen = new Set<number>();
    const stop = subscribePrefsSnapshot(() => seen.add(getViewState().zoom));

    merge({ a: arranged });
    expect(getViewState().zoom).toBe(200);
    gate.resolve();

    await vi.waitFor(() => expect(getViewState().sortKey).toBe("manual"));
    stop();
    expect(seen).toEqual(new Set([200]));
    expect(stored.folderViews.a).toMatchObject({ ...arranged, zoom: 200 });
  });

  it("keeps the view a folder was showing when it gets its first setting", async () => {
    setLayout("list");
    setZoom(200);
    open("new");
    expect(getViewState().layout).toBe("list");

    await saveFolderPresentation("new", { icon: "camera" });

    expect(stored.folderViews.new).toMatchObject({
      icon: "camera",
      layout: "list",
      zoom: 200,
    });
    expect(getViewState()).toMatchObject({ layout: "list", zoom: 200 });
  });

  it("starts Custom Order from the order on screen", async () => {
    merge({ a: { sortKey: "title", sortDir: "asc" } });
    open("a");

    await sortFolder("a", "manual");

    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      sortKey: "title",
      sortDir: "asc",
      scope: { folderIds: ["a"] },
    });
    expect(writes).toHaveLength(1);
    expect(writes[0]?.a?.sortKey).toBe("manual");
    expect(customOrder(writes[0]?.a)).toEqual(["three", "one", "two"]);
    expect(getViewState().sortKey).toBe("manual");
  });

  it("starts Custom Order from a sort the link asked for", async () => {
    open("a");
    applyLocationView(
      {
        q: "",
        query: EMPTY_QUERY,
        semanticQuery: null,
        searchAllView: null,
        urlSort: { key: "rating", dir: "desc" },
      },
      false,
    );

    await sortFolder("a", "manual");

    expect(listed[0]).toMatchObject({ sortKey: "rating", sortDir: "desc" });
    expect(currentSort().key).toBe("manual");
  });

  it("keeps a Folder's order and direction while another sort is on", async () => {
    merge({ a: { ...arranged, sortDir: "desc" } });
    open("a");

    await sortFolder("a", "title");
    await vi.waitFor(() => expect(stored.folderViews.a?.sortKey).toBe("title"));
    expect(stored.folderViews.a?.sortDir).toBe("desc");
    await sortFolder("a", "manual");

    expect(listed).toEqual([]);
    expect(stored.folderViews.a).toMatchObject(arranged);
  });

  it("sorts a Folder that isn't open from its own settings", async () => {
    open("a");
    merge({ b: { sortKey: "type", sortDir: "asc", includeSubfolders: false } });

    await sortFolder("b", "manual");

    expect(listed[0]).toMatchObject({ sortKey: "type", sortDir: "asc" });
    expect(customOrder(stored.folderViews.b)).toEqual(["three", "one", "two"]);
    expect(getViewState().sortKey).toBe("savedAt");
  });

  it("keeps a sort picked while Custom Order was still starting", async () => {
    open("a");

    const starting = sortFolder("a", "manual");
    setSort({ key: "title", dir: "asc" });
    await starting;

    await vi.waitFor(() => expect(stored.folderViews.a?.sortKey).toBe("title"));
    expect(getViewState().sortKey).toBe("title");
  });
});
