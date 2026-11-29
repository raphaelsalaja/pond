import {
  folders as folderRows,
  saveFolders,
  saves as saveRows,
} from "@pond/schema/db";
import type { Folder, SourceSyncPrefs } from "@pond/schema/db";
import { sourceLabel } from "@pond/schema/sources";
import Database from "better-sqlite3";
import { drizzle } from "drizzle-orm/better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { eventTables, libraryTables } from "../../database/tables";
import { initializePondSchema } from "../../db";
import {
  fileCollectionSaves,
  selectFolderlessSaves,
} from "./collection-folders";
import type { CollectionFolderStore } from "./collection-folders";

function folder(id: string, name: string, parentId: string | null): Folder {
  return {
    id,
    name,
    parentId,
    color: null,
    sortOrder: 0,
    createdAt: new Date(0),
  };
}

function fakeStore(
  initial: Array<Folder>,
  saves: Record<string, string>,
  posts: Record<string, string> = {},
) {
  const folders = [...initial];
  const memberships = new Map<string, Array<string>>();
  let next = 0;
  const store = {
    listFolders: async () => [...folders],
    createFolder: async (name: string, parentId: string | null) => {
      const created = folder(`f${++next}`, name, parentId);
      folders.push(created);
      return created;
    },
    saveIds: async (_source: string, sourceIds: Array<string>) =>
      new Map(
        sourceIds.flatMap((id) => {
          const saveId = saves[id];
          return saveId ? [[id, saveId] as const] : [];
        }),
      ),
    folderIds: async () => memberships,
    folderlessSaves: async () =>
      Object.entries(saves).flatMap(([sourceId, saveId]) =>
        memberships.get(saveId)?.length
          ? []
          : [{ saveId, sourceId, postSourceId: posts[saveId] ?? sourceId }],
      ),
    assign: async (
      assignments: Array<{ saveId: string; folderIds: Array<string> }>,
    ) => {
      for (const { saveId, folderIds } of assignments) {
        memberships.set(saveId, folderIds);
      }
    },
    rememberFolders: async () => {},
  } satisfies CollectionFolderStore;
  vi.spyOn(store, "listFolders");
  vi.spyOn(store, "createFolder");
  vi.spyOn(store, "assign");
  vi.spyOn(store, "rememberFolders");
  return { store, folders, memberships };
}

const DESIGN = { id: "c1", name: "Design" };
const TYPE = { id: "c2", name: "Type" };

function twitter(sync: Partial<SourceSyncPrefs> = {}) {
  return {
    id: "twitter:1",
    source: "twitter" as const,
    sync: {
      lastSyncedAt: null,
      lastError: null,
      highWaterMark: null,
      lastFullSyncAt: null,
      knownCount: 0,
      runningSince: null,
      importScope: {
        listKinds: ["saved" as const],
        collections: [DESIGN, TYPE],
      },
      ...sync,
    },
  };
}

describe("fileCollectionSaves", () => {
  it("files each save under Source / collection and remembers the Folders", async () => {
    const { store, folders, memberships } = fakeStore([], {
      t1: "s1",
      t2: "s2",
    });
    memberships.set("s1", ["mine"]);

    await expect(
      fileCollectionSaves(
        twitter(),
        [
          { sourceId: "t1", collectionIds: ["c1"] },
          { sourceId: "t2", collectionIds: ["c1", "c2"] },
          { sourceId: "t3", collectionIds: ["c2"] },
        ],
        store,
      ),
    ).resolves.toBe(2);

    const root = folders.find((f) => f.parentId === null);
    expect(root?.name).toBe(sourceLabel("twitter"));
    const design = folders.find((f) => f.name === "Design");
    const type = folders.find((f) => f.name === "Type");
    expect(design?.parentId).toBe(root?.id);
    expect(memberships.get("s1")).toEqual(["mine", design?.id]);
    expect(memberships.get("s2")).toEqual([design?.id, type?.id]);
    expect(store.rememberFolders).toHaveBeenCalledWith("twitter:1", {
      collectionFolders: { c1: design?.id, c2: type?.id },
    });
  });

  it("files every collection the sync listed when none are picked", async () => {
    const { store, folders, memberships } = fakeStore([], {
      t1: "s1",
      t2: "s2",
    });

    await expect(
      fileCollectionSaves(
        twitter({ importScope: { addToFolders: true } }),
        [
          { sourceId: "t1" },
          { sourceId: "t1", collectionIds: ["c1"] },
          { sourceId: "t1", collectionIds: ["c2"] },
          { sourceId: "t2", collectionIds: ["c2"] },
        ],
        store,
        [DESIGN, TYPE],
      ),
    ).resolves.toBe(2);

    const design = folders.find((f) => f.name === "Design");
    const type = folders.find((f) => f.name === "Type");
    expect(memberships.get("s1")).toEqual([design?.id, type?.id]);
    expect(memberships.get("s2")).toEqual([type?.id]);
  });

  it("ignores listed collections unless filing every one is on", async () => {
    const { store } = fakeStore([], { t1: "s1" });
    await expect(
      fileCollectionSaves(
        twitter({ importScope: {} }),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
        [DESIGN],
      ),
    ).resolves.toBe(0);
  });

  it("reuses a remembered Folder after you rename it", async () => {
    const renamed = folder("kept", "Moodboard", "root");
    const { store, memberships } = fakeStore(
      [folder("root", sourceLabel("twitter"), null), renamed],
      { t1: "s1" },
    );

    await fileCollectionSaves(
      twitter({
        importScope: { listKinds: ["saved"], collections: [DESIGN] },
        collectionFolders: { c1: "kept" },
      }),
      [{ sourceId: "t1", collectionIds: ["c1"] }],
      store,
    );

    expect(store.createFolder).not.toHaveBeenCalled();
    expect(store.rememberFolders).not.toHaveBeenCalled();
    expect(memberships.get("s1")).toEqual(["kept"]);
  });

  it("leaves Folders alone when Add to Folders is off", async () => {
    const { store } = fakeStore([], { t1: "s1" });

    await expect(
      fileCollectionSaves(
        twitter({
          importScope: {
            listKinds: ["saved"],
            collections: [DESIGN],
            addToFolders: false,
          },
        }),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
      ),
    ).resolves.toBe(0);
    expect(store.listFolders).not.toHaveBeenCalled();
  });

  it("skips saves already in their Folder", async () => {
    const { store, memberships } = fakeStore(
      [
        folder("root", sourceLabel("twitter"), null),
        folder("d", "Design", "root"),
      ],
      { t1: "s1" },
    );
    memberships.set("s1", ["d"]);

    await expect(
      fileCollectionSaves(
        twitter({
          importScope: { listKinds: ["saved"], collections: [DESIGN] },
        }),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
      ),
    ).resolves.toBe(0);
    expect(store.assign).not.toHaveBeenCalled();
  });
});

const every = () => twitter({ importScope: { addToFolders: true } });

describe("fileCollectionSaves with saves in no collection", () => {
  it("files every save in no collection or Folder into the Source's Folder", async () => {
    const { store, folders, memberships } = fakeStore(
      [folder("mine", "Inspiration", null)],
      { t1: "s1", t2: "s2", t3: "s3", slide: "s4" },
      { s4: "t1" },
    );
    memberships.set("s3", ["mine"]);

    await expect(
      fileCollectionSaves(
        every(),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
        [DESIGN, TYPE],
        { kind: "library" },
      ),
    ).resolves.toBe(2);

    const root = folders.find(
      (f) => f.parentId === null && f.name === sourceLabel("twitter"),
    );
    const design = folders.find((f) => f.name === "Design");
    expect(design?.parentId).toBe(root?.id);
    expect(memberships.get("s1")).toEqual([design?.id]);
    expect(memberships.get("s2")).toEqual([root?.id]);
    expect(memberships.get("s3")).toEqual(["mine"]);
    expect(memberships.get("s4")).toBeUndefined();
  });

  it("files only the named saves that are in no Folder", async () => {
    const { store, memberships } = fakeStore(
      [
        folder("root", sourceLabel("twitter"), null),
        folder("d", "Design", "root"),
      ],
      { t1: "s1", t2: "s2", t3: "s3", old: "s4" },
    );
    memberships.set("s3", ["elsewhere"]);

    await expect(
      fileCollectionSaves(
        every(),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
        [DESIGN],
        { kind: "saves", sourceIds: ["t1", "t2", "t3", "gone"] },
      ),
    ).resolves.toBe(2);

    expect(memberships.get("s1")).toEqual(["d"]);
    expect(memberships.get("s2")).toEqual(["root"]);
    expect(memberships.get("s3")).toEqual(["elsewhere"]);
    expect(memberships.get("s4")).toBeUndefined();
  });

  it("keeps using the Source's Folder after you rename it", async () => {
    const { store, folders, memberships } = fakeStore(
      [folder("root", "X Bookmarks", null), folder("d", "Design", "root")],
      { t1: "s1" },
    );

    await fileCollectionSaves(
      twitter({
        importScope: { addToFolders: true },
        collectionFolders: { c1: "d" },
      }),
      [],
      store,
      [DESIGN],
      { kind: "library" },
    );

    expect(store.createFolder).not.toHaveBeenCalled();
    expect(folders).toHaveLength(2);
    expect(memberships.get("s1")).toEqual(["root"]);
  });

  it("leaves saves in no collection alone when only picked collections file", async () => {
    const { store, memberships } = fakeStore([], { t1: "s1", t2: "s2" });

    await expect(
      fileCollectionSaves(
        twitter(),
        [{ sourceId: "t1", collectionIds: ["c1"] }],
        store,
        [],
        { kind: "library" },
      ),
    ).resolves.toBe(1);
    expect(memberships.get("s2")).toBeUndefined();
  });
});

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const databases: Array<Database.Database> = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

const tweetRow = (
  id: string,
  values: Partial<typeof saveRows.$inferInsert> = {},
) => ({
  id,
  source: "twitter" as const,
  sourceId: id,
  url: `https://x.com/i/status/${id}`,
  accountId: "twitter:1",
  listKinds: ["saved" as const],
  status: "complete" as const,
  ...values,
});

describe.skipIf(!nativeSqliteAvailable())("selectFolderlessSaves", () => {
  it("finds the Account's live saves in no Folder and leaves out likes", () => {
    const sqlite = new Database(":memory:");
    databases.push(sqlite);
    initializePondSchema(sqlite, () => false);
    const db = Object.assign(
      drizzle(sqlite, { schema: { ...libraryTables, ...eventTables } }),
      { $raw: sqlite },
    );
    db.insert(saveRows)
      .values([
        tweetRow("bookmark"),
        tweetRow("unlisted", { listKinds: [], accountId: null }),
        tweetRow("both", { listKinds: ["liked", "saved"] }),
        tweetRow("slide"),
        tweetRow("liked", { listKinds: ["liked"] }),
        tweetRow("filed"),
        tweetRow("trashed", { deletedAt: new Date(1) }),
        tweetRow("filtered", { status: "skipped" }),
        tweetRow("other-account", { accountId: "twitter:2" }),
        tweetRow("instagram", { source: "instagram" }),
      ])
      .run();
    sqlite
      .prepare("UPDATE saves SET raw_slim = ? WHERE id = 'slide'")
      .run(JSON.stringify({ split: { sourceId: "post", media: [0] } }));
    db.insert(folderRows).values({ id: "mine", name: "Mine" }).run();
    db.insert(saveFolders).values({ saveId: "filed", folderId: "mine" }).run();

    const found = selectFolderlessSaves(db, {
      id: "twitter:1",
      source: "twitter",
    });
    expect(found.toSorted((a, b) => a.saveId.localeCompare(b.saveId))).toEqual([
      { saveId: "bookmark", sourceId: "bookmark", postSourceId: "bookmark" },
      { saveId: "both", sourceId: "both", postSourceId: "both" },
      { saveId: "slide", sourceId: "slide", postSourceId: "post" },
      { saveId: "unlisted", sourceId: "unlisted", postSourceId: "unlisted" },
    ]);
  });
});
