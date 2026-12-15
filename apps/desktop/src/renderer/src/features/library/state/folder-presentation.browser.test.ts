import { PrefsSchema } from "@pond/schema";
import type { Prefs } from "@pond/schema";
import type { WirePrefsPatch } from "@shared/wire";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  getPrefsSnapshot,
  loadPrefs,
  subscribePrefsSnapshot,
} from "@/shared/state/prefs";
import { bridge } from "@/shared/test/pond-bridge";
import { saveFolderPresentation } from "./folder-presentation";
import {
  activateFolderPresentation,
  getViewState,
  setLayout,
  setSort,
  setZoom,
} from "./view-store";

type FolderViewsPatch = WirePrefsPatch["folderViews"];

const arranged = { sortKey: "manual", manualOrder: ["two", "one"] };

/** The prefs store subscribes once per page and the bridge forgets listeners between tests, so its listener is kept here. */
let deliver: ((prefs: Prefs) => void) | undefined;

const open = (id: string) =>
  activateFolderPresentation(id, getPrefsSnapshot()?.folderViews[id]);

describe("folder view settings", () => {
  let stored: Prefs;
  let hold: Promise<void> | null = null;
  let stopFollowing: (() => void) | undefined;
  const writes: Array<FolderViewsPatch> = [];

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
    hold = null;
    stored = PrefsSchema.parse({ folderViews: { a: { zoom: 130 } } });
    bridge.use({
      query: {
        "settings.getPrefs": () => stored,
        "settings.setPrefs": async (patch) => {
          writes.push(patch?.folderViews);
          await hold;
          merge(patch?.folderViews);
          return { ok: true, prefs: stored };
        },
      },
    });
    await loadPrefs();
    deliver ??= vi.mocked(window.pond.onPrefsChanged).mock.calls[0]?.[0];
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
});
