import { LEGACY_WATCHED_FOLDER_ID, PrefsSchema } from "@pond/schema/db";
import type { DeepPartial, Prefs, SyncAccounts } from "@pond/schema/db";
import { describe, expect, it } from "vitest";

import {
  mergeAppSlice,
  mergePondSlice,
  mergePrefs,
  normalizeStoredPrefs,
  splitPrefsPatch,
  withoutFolderPrefs,
} from "./prefs-scope";

type LegacyPrefs = DeepPartial<Prefs> & {
  window?: DeepPartial<Prefs["window"]> & { textZoom?: number };
};

function legacyWindowPrefs(textZoom: number): DeepPartial<Prefs> {
  const prefs: LegacyPrefs = { window: { textZoom } };
  return prefs;
}

it("keeps All and Trash visible in the sidebar", () => {
  const prefs = PrefsSchema.parse({
    sidebar: {
      destinations: {
        all: false,
        trash: false,
        random: false,
      },
    },
  });

  expect(prefs.sidebar.destinations.all).toBe(true);
  expect(prefs.sidebar.destinations.trash).toBe(true);
  expect(prefs.sidebar.destinations.random).toBe(false);
});

it("completes saved destination order", () => {
  const prefs = PrefsSchema.parse({
    sidebar: { order: ["trash", "all", "trash"] },
  });

  expect(prefs.sidebar.badgeStyle).toBe("count");
  expect(prefs.sidebar.order).toEqual([
    "trash",
    "sources",
    "downloads",
    "all",
    "inbox",
    "uncategorized",
    "untagged",
    "recentlyAdded",
    "recentlyUsed",
    "tags",
    "random",
    "splitPosts",
    "notes",
  ]);
});

it("adds Notes to a sidebar saved before it existed without moving the rest", () => {
  const saved = [
    "trash",
    "splitPosts",
    "all",
    "random",
    "inbox",
    "uncategorized",
    "untagged",
    "recentlyAdded",
    "recentlyUsed",
    "tags",
    "downloads",
    "sources",
  ];
  const prefs = PrefsSchema.parse({
    sidebar: {
      order: saved,
      destinations: { random: false, splitPosts: false },
    },
  });

  expect(prefs.sidebar.order.filter((item) => item !== "notes")).toEqual(saved);
  expect(prefs.sidebar.order.indexOf("notes")).toBe(
    prefs.sidebar.order.indexOf("splitPosts") + 1,
  );
  expect(prefs.sidebar.destinations.notes).toBe(true);
  expect(prefs.sidebar.destinations.random).toBe(false);
  expect(prefs.sidebar.destinations.splitPosts).toBe(false);
});

it("keeps Notes hidden once it is hidden from the sidebar", () => {
  const prefs = PrefsSchema.parse({
    sidebar: { destinations: { notes: false } },
  });

  expect(prefs.sidebar.destinations.notes).toBe(false);
});

it("keeps a saved sidebar layout that names a retired destination", () => {
  const prefs = PrefsSchema.parse({
    sidebar: {
      order: ["trash", "assistant", "all"],
      badgeOverrides: { assistant: "none", trash: "none" },
    },
  });

  expect(prefs.sidebar.order.slice(0, 2)).toEqual(["trash", "sources"]);
  expect(prefs.sidebar.order).not.toContain("assistant");
  expect(prefs.sidebar.badgeOverrides).toEqual({ trash: "none" });
});

describe("splitPrefsPatch", () => {
  it("defaults to fetching on each computer and keeps the switch out of the Library", () => {
    expect(
      mergePrefs({ system: { proxyMode: "direct" } }, {}).system
        .fetchOnThisDevice,
    ).toBe(true);
    const patch = { system: { fetchOnThisDevice: false } };
    expect(splitPrefsPatch(patch)).toEqual({ app: patch, pond: {} });
    expect(mergeAppSlice({}, patch).system.fetchOnThisDevice).toBe(false);
  });

  it("defaults to processing on each computer and keeps the switch out of the Library", () => {
    expect(mergePrefs({}, {}).system.processOnThisDevice).toBe(true);
    const patch = { system: { processOnThisDevice: false } };
    expect(splitPrefsPatch(patch)).toEqual({ app: patch, pond: {} });
    expect(mergeAppSlice({}, patch).system.processOnThisDevice).toBe(false);
  });

  it("routes appearance (preferences) to the library slice", () => {
    const { app, pond } = splitPrefsPatch({
      preferences: { lightPresetId: "mint" },
      window: { restorePosition: false },
    });
    expect(pond).toEqual({ preferences: { lightPresetId: "mint" } });
    expect(app).toEqual({ window: { restorePosition: false } });
  });

  it("defaults text size and clamps invalid saved values", () => {
    expect(PrefsSchema.parse({}).window.textSize).toBe(13);
    expect(
      PrefsSchema.parse({ window: { textSize: 16 } }).window.textSize,
    ).toBe(16);
    expect(
      PrefsSchema.parse({ window: { textSize: 500 } }).window.textSize,
    ).toBe(13);
  });

  it("migrates the first pass's percentage text size before defaults fill in", () => {
    expect(mergeAppSlice(legacyWindowPrefs(100)).window.textSize).toBe(13);
    expect(mergeAppSlice(legacyWindowPrefs(125)).window.textSize).toBe(16);
    expect(mergeAppSlice(legacyWindowPrefs(150)).window.textSize).toBe(18);

    const currentWins: LegacyPrefs = {
      window: { textSize: 15, textZoom: 150 },
    };
    expect(mergeAppSlice(currentWins).window.textSize).toBe(15);
  });

  it("keeps feedback and sidebar behavior in the app slice", () => {
    const { app, pond } = splitPrefsPatch({
      window: { interfaceZoom: 150, textSize: 16 },
      sidebar: { badgeStyle: "none" },
      feedback: {
        sounds: { saveDeletion: false },
        notifications: { autoImport: false },
      },
    });
    expect(app).toMatchObject({
      window: { interfaceZoom: 150, textSize: 16 },
      sidebar: { badgeStyle: "none" },
      feedback: {
        sounds: { saveDeletion: false },
        notifications: { autoImport: false },
      },
    });
    expect(pond).toEqual({});
  });

  it("starts new Canvases with the grid and keeps the default with this computer", () => {
    expect(PrefsSchema.parse({}).canvas.grid).toBe(true);
    const { app, pond } = splitPrefsPatch({ canvas: { grid: false } });
    expect(app).toEqual({ canvas: { grid: false } });
    expect(pond).toEqual({});
    expect(mergeAppSlice({}, app).canvas.grid).toBe(false);
  });

  it("places new Saves on a Canvas as before until the defaults are turned on", () => {
    expect(PrefsSchema.parse({}).canvas).toEqual({
      grid: true,
      hideDetails: false,
      originalAspect: false,
      lockAspect: false,
    });
    const merged = mergeAppSlice({}, { canvas: { lockAspect: true } }).canvas;
    expect(merged).toMatchObject({ grid: true, lockAspect: true });
  });

  it("keeps the setup acknowledgement with this computer, not the library", () => {
    expect(PrefsSchema.parse({}).setup.version).toBe(0);
    const { app, pond } = splitPrefsPatch({ setup: { version: 1 } });
    expect(app).toEqual({ setup: { version: 1 } });
    expect(pond).toEqual({});
    expect(mergeAppSlice({}, app).setup.version).toBe(1);
  });

  it("keeps seen notices with the library, since each library has its own saves to announce", () => {
    expect(PrefsSchema.parse({}).notices.seen).toEqual([]);
    const { app, pond } = splitPrefsPatch({
      notices: { seen: ["arena-links-web-pages"] },
    });
    expect(app).toEqual({});
    expect(pond).toEqual({ notices: { seen: ["arena-links-web-pages"] } });
    expect(mergePondSlice({}, pond).notices.seen).toEqual([
      "arena-links-web-pages",
    ]);
  });

  it("keeps the docked Note and its width with the library, since Note IDs belong to one library", () => {
    expect(PrefsSchema.parse({}).noteDock).toEqual({
      noteId: null,
      width: null,
    });
    const { app, pond } = splitPrefsPatch({
      noteDock: { noteId: "note-1", width: 480 },
    });
    expect(app).toEqual({});
    const stored = mergePondSlice({}, pond);
    expect(stored.noteDock).toEqual({ noteId: "note-1", width: 480 });
    expect(
      mergePondSlice(stored, { noteDock: { noteId: null } }).noteDock,
    ).toEqual({ noteId: null, width: 480 });
  });

  it("keeps the drag to file ring with the library, since folder IDs belong to one library", () => {
    expect(PrefsSchema.parse({}).fileRing.items).toBeNull();
    const items = [{ kind: "folder" as const, folderId: "moodboard" }];
    const { app, pond } = splitPrefsPatch({ fileRing: { items } });
    expect(app).toEqual({});
    expect(mergePondSlice({}, pond).fileRing.items).toEqual(items);
    expect(
      mergePondSlice(pond, { fileRing: { items: null } }).fileRing,
    ).toEqual({ items: null });
  });

  it("drops ring items this build doesn't know without resetting the rest", () => {
    const { fileRing } = PrefsSchema.parse({
      fileRing: {
        items: [
          { kind: "action", action: "new-folder" },
          { kind: "action", action: "retired" },
          { kind: "folder", folderId: "a" },
          { kind: "folder", folderId: "a" },
          { kind: "folder", folderId: "b" },
          { kind: "folder", folderId: "c" },
          { kind: "folder", folderId: "d" },
          { kind: "folder", folderId: "e" },
          { kind: "folder", folderId: "f" },
        ],
      },
    });
    expect(fileRing.items).toEqual([
      { kind: "action", action: "new-folder" },
      { kind: "folder", folderId: "a" },
      { kind: "folder", folderId: "b" },
      { kind: "folder", folderId: "c" },
      { kind: "folder", folderId: "d" },
      { kind: "folder", folderId: "e" },
    ]);
  });
});

describe("normalizeStoredPrefs", () => {
  it("passes a v3 blob through untouched", () => {
    const stored = { version: 3 as const, app: { window: {} }, pending: null };
    expect(normalizeStoredPrefs(stored)).toBe(stored);
  });

  it("falls back to empty slices for unrecognized input", () => {
    const stored = normalizeStoredPrefs("garbage");
    expect(stored).toEqual({ version: 3, app: {}, pending: null });
  });
});

describe("mergePondSlice (sync account registry)", () => {
  const account: SyncAccounts[string] = {
    id: "01ACCOUNT",
    source: "twitter",
    handle: "personal",
    identityKey: "783214",
    label: null,
    addedAt: "2026-01-01T00:00:00.000Z",
    sync: {
      lastSyncedAt: null,
      lastError: null,
      highWaterMark: null,
      lastFullSyncAt: null,
      knownCount: 0,
      runningSince: null,
    },
  };

  it("keeps the account registry intact across unrelated sync patches", () => {
    const base = {
      sync: { accounts: { [account.id]: account } },
    };
    const next = mergePondSlice(base, {
      sync: { cron: { enabled: false, intervalHours: 12 } },
    });
    expect(next.sync.accounts).toEqual({ [account.id]: account });
    expect(next.sync.cron).toEqual({ enabled: false, intervalHours: 12 });
  });

  it("drops accounts for a source Pond doesn't know", () => {
    const prefs = PrefsSchema.parse({
      sync: {
        accounts: {
          [account.id]: account,
          "02GONE": { ...account, id: "02GONE", source: "gone" },
        },
      },
    });
    expect(prefs.sync.accounts).toEqual({ [account.id]: account });
  });
});

it("persists shortcut and viewer patches while allowing overrides to be reset", () => {
  const first = mergeAppSlice(
    {},
    {
      shortcuts: { profile: "eagle", overrides: { "save.add-tag": "Alt+T" } },
      viewer: {},
    },
  );
  expect(first.shortcuts).toEqual({
    profile: "eagle",
    overrides: { "save.add-tag": "Alt+T" },
  });
  const second = mergeAppSlice(first, { shortcuts: { overrides: {} } });
  expect(second.shortcuts).toEqual({ profile: "eagle", overrides: {} });
  expect(
    splitPrefsPatch({ shortcuts: second.shortcuts }).app.shortcuts,
  ).toEqual(second.shortcuts);
});

it("keeps independent folder presentations in the portable library slice", () => {
  const first = mergePondSlice(
    {},
    {
      folderViews: {
        a: { layout: "grid", sortKey: "manual", manualOrder: ["two", "one"] },
      },
    },
  );
  const next = mergePondSlice(first, {
    folderViews: { b: { layout: "list", randomSeed: "seed-b" } },
  });
  expect(next.folderViews.a).toMatchObject({
    layout: "grid",
    sortKey: "manual",
    manualOrder: ["two", "one"],
  });
  expect(next.folderViews.b).toMatchObject({
    layout: "list",
    randomSeed: "seed-b",
  });
  const split = splitPrefsPatch({ folderViews: next.folderViews });
  expect(split.pond.folderViews).toEqual(next.folderViews);
  expect(split.app).not.toHaveProperty("folderViews");
});

it("merges a folder's view settings field by field", () => {
  const stored = mergePondSlice(
    {},
    {
      folderViews: {
        a: {
          sortKey: "manual",
          manualOrder: ["two", "one"],
          quickAccess: true,
          quickAccessOrder: 3,
        },
      },
      savedViewViews: { reading: { icon: "bookmark", color: "blue" } },
    },
  );
  const next = mergePondSlice(stored, {
    folderViews: { a: { zoom: 200, quickAccessOrder: undefined } },
    savedViewViews: { reading: { color: "pink" } },
  });
  expect(next.folderViews.a).toMatchObject({
    sortKey: "manual",
    manualOrder: ["two", "one"],
    quickAccess: true,
    zoom: 200,
  });
  expect(next.folderViews.a?.quickAccessOrder).toBeUndefined();
  expect(next.savedViewViews.reading).toEqual({
    icon: "bookmark",
    color: "pink",
  });
});

it("keeps Saved View presentations in the portable library slice", () => {
  const next = mergePondSlice(
    {},
    {
      savedViewViews: {
        reading: {
          icon: "bookmark",
          color: "blue",
          quickAccess: true,
          quickAccessOrder: 0,
        },
      },
    },
  );
  expect(next.savedViewViews.reading).toEqual({
    icon: "bookmark",
    color: "blue",
    quickAccess: true,
    quickAccessOrder: 0,
  });
  const split = splitPrefsPatch({ savedViewViews: next.savedViewViews });
  expect(split.pond.savedViewViews).toEqual(next.savedViewViews);
  expect(split.app).not.toHaveProperty("savedViewViews");
});

it("keeps automatic folder rules portable and isolated to their library", () => {
  const first = mergePondSlice(
    {},
    { folderRules: { a: { automaticTags: ["Work"] } } },
  );
  const next = mergePondSlice(first, {
    folderRules: { b: { automaticTags: ["Print"] } },
  });
  expect(next.folderRules).toEqual({
    a: { automaticTags: ["Work"] },
    b: { automaticTags: ["Print"] },
  });
  const split = splitPrefsPatch({ folderRules: next.folderRules });
  expect(split.pond.folderRules).toEqual(next.folderRules);
  expect(split.app).not.toHaveProperty("folderRules");
});

it("removes only the named folders' view settings and Auto-Tags", () => {
  const slice = {
    folderViews: { a: { layout: "grid" as const }, b: { zoom: 200 } },
    folderRules: { a: { automaticTags: ["Work"] } },
    notices: { seen: ["kept"] },
  };
  const next = mergePondSlice(withoutFolderPrefs(slice, ["a"]));
  expect(Object.keys(next.folderViews)).toEqual(["b"]);
  expect(next.folderRules).toEqual({});
  expect(next.notices.seen).toEqual(["kept"]);
  expect(Object.keys(mergePondSlice(slice).folderViews)).toEqual(["a", "b"]);
});

it("deep-merges app feedback and sidebar destination preferences", () => {
  const next = mergeAppSlice(
    {
      feedback: {
        sounds: { saveDeletion: false },
        notifications: { autoImport: false },
      },
      sidebar: { destinations: { random: false } },
    },
    {
      feedback: {
        sounds: { folderDeletion: false },
        notifications: { extensionCapture: false },
      },
      sidebar: { destinations: { sources: false } },
    },
  );

  expect(next.feedback.sounds).toMatchObject({
    saveDeletion: false,
    folderDeletion: false,
  });
  expect(next.feedback.notifications).toMatchObject({
    autoImport: false,
    extensionCapture: false,
  });
  expect(next.sidebar.destinations).toMatchObject({
    random: false,
    sources: false,
  });
});

it("keeps browser extension settings with this computer and merges site flags", () => {
  const { app, pond } = splitPrefsPatch({
    extension: { enabled: { twitter: false } },
  });
  expect(app).toEqual({ extension: { enabled: { twitter: false } } });
  expect(pond).toEqual({});

  const next = mergeAppSlice(app, {
    extension: { enabled: { reddit: false }, altClick: false },
  });
  expect(next.extension.enabled).toEqual({ twitter: false, reddit: false });
  expect(next.extension.altClick).toBe(false);
  expect(next.extension.askDetails).toBe(true);
});

/** The app slice of a settings row as Pond stored it before it watched several folders. */
function storedApp(autoImport: string) {
  return normalizeStoredPrefs(
    JSON.parse(
      `{"version":3,"app":{"autoImport":${autoImport}},"pending":null}`,
    ),
  ).app;
}

describe("watched folders", () => {
  const legacy = storedApp(
    '{"enabled":true,"path":"/Users/me/Desktop/Inspiration","mode":"move"}',
  );

  it("moves the one folder stored before Pond watched several into the list", () => {
    expect(mergePrefs(legacy, {}).autoImport).toEqual({
      folders: [
        {
          id: LEGACY_WATCHED_FOLDER_ID,
          path: "/Users/me/Desktop/Inspiration",
          enabled: true,
          mode: "move",
          label: null,
        },
      ],
    });
  });

  it("keeps a paused legacy folder paused", () => {
    expect(
      mergePrefs(storedApp('{"enabled":false,"path":"/Users/me/Inbox"}'), {})
        .autoImport.folders,
    ).toEqual([
      {
        id: LEGACY_WATCHED_FOLDER_ID,
        path: "/Users/me/Inbox",
        enabled: false,
        mode: "copy",
        label: null,
      },
    ]);
  });

  it("migrates a stopped legacy folder to no folders", () => {
    expect(
      mergePrefs(storedApp('{"enabled":false,"path":""}'), {}).autoImport,
    ).toEqual({ folders: [] });
  });

  it("stores the migrated list on the next app change", () => {
    const stored = mergeAppSlice(legacy, {
      quickCapture: { menuBarIcon: false },
    });
    expect(stored.autoImport.folders.map((folder) => folder.id)).toEqual([
      LEGACY_WATCHED_FOLDER_ID,
    ]);
    expect(stored.autoImport).not.toHaveProperty("path");
  });

  it("adds a second folder without dropping the migrated one", () => {
    const migrated = mergeAppSlice(legacy);
    const stored = mergeAppSlice(legacy, {
      autoImport: {
        folders: [
          ...migrated.autoImport.folders,
          {
            id: "folder-screenshots",
            path: "/Users/me/Desktop/Screenshots",
            enabled: true,
            mode: "copy",
            label: null,
          },
        ],
      },
    });
    expect(stored.autoImport.folders.map((folder) => folder.path)).toEqual([
      "/Users/me/Desktop/Inspiration",
      "/Users/me/Desktop/Screenshots",
    ]);
  });

  it("doesn't bring back a removed legacy folder", () => {
    const stored = mergeAppSlice(legacy, { autoImport: { folders: [] } });
    expect(stored.autoImport.folders).toEqual([]);
    expect(mergePrefs(stored, {}).autoImport.folders).toEqual([]);
  });

  it("drops a folder entry without an id or path and keeps the rest", () => {
    expect(
      PrefsSchema.parse({
        autoImport: {
          folders: [
            { path: "/Users/me/NoId" },
            { id: "folder-a", path: "/Users/me/A" },
          ],
        },
      }).autoImport.folders,
    ).toEqual([
      {
        id: "folder-a",
        path: "/Users/me/A",
        enabled: true,
        mode: "copy",
        label: null,
      },
    ]);
  });
});
