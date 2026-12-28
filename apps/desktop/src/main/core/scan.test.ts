import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  deletedSourceIds,
  libraryScan,
  saveFolders,
  saves,
  tasks,
} from "@pond/schema/db";
import type { SyncAction } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../database/client";
import { initializePondSchema } from "../db";
import { duplicateSourceId } from "../lib/duplicate-source-id";
import { isForeignInfo } from "../lib/info-ledger";
import { writeBundleJson } from "../lib/library-config";
import {
  mergeIntoNewerInfo,
  personFieldsIn,
  StoredInfoDocSchema,
} from "../lib/library-format";
import { loadLibrarySaves } from "./duplicates/library";
import { sourceMatches } from "./duplicates/matchers/source";
import { writeFolderMemberships } from "./folder-transaction";
import { createMutationQueue } from "./mutation-queue";
import {
  applyLibraryChanges,
  indexUnseenLibraryItems,
  reconcileLibraryIndex,
} from "./scan";
import type { DuplicateCopies } from "./scan";
import { writeTagsBundle } from "./tags-bundle";

function nativeAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}
const roots: Array<string> = [];
const opened: Array<Database.Database> = [];
afterEach(async () => {
  for (const db of opened.splice(0)) db.close();
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pond-scan-"));
  roots.push(root);
  const raw = new Database(":memory:");
  opened.push(raw);
  initializePondSchema(raw, () => false);
  const db = wrapSqlite(raw);
  const mutate = createMutationQueue().run;
  const actions: Array<SyncAction> = [];
  const changes = actions;
  const runtime = {
    root,
    db,
    mutate,
    changed: (action: SyncAction) => {
      actions.push(action);
    },
  };
  const scan = () => reconcileLibraryIndex(runtime);
  const changed = (ids: Array<string>, organization = false) =>
    applyLibraryChanges(runtime, { saves: new Set(ids), organization });
  raw.exec("insert into folders(id,name) values('folder','References')");
  const directory = join(root, "items", "image.info");
  await mkdir(directory, { recursive: true });
  const metadata = {
    schema: 3,
    id: "image",
    source: "local",
    sourceId: "image",
    url: "pond:image",
    title: "Original",
    tags: ["Design"],
    folderIds: ["folder"],
    mediaType: "image",
    coverIndex: 0,
    width: 20,
    height: 10,
    files: [
      {
        kind: "cover",
        path: "photo.png",
        sha256: "hash",
        size: 4,
        mimeType: "image/png",
        width: 20,
        height: 10,
      },
    ],
    savedAt: "2020-01-02T00:00:00Z",
    createdAt: "2019-01-02T00:00:00Z",
    publishedAt: "2018-01-02T00:00:00Z",
    notes: "Review",
    userData: {
      rating: 4,
      dominantColors: ["#112233"],
      rotate: 90,
      flipX: false,
      flipY: false,
      crop: null,
    },
  };
  const path = join(directory, "info.json");
  await writeFile(path, JSON.stringify(metadata));
  await writeFile(join(directory, "photo.png"), "data");
  return {
    db,
    raw,
    root,
    runtime,
    directory,
    path,
    metadata,
    scan,
    changed,
    actions,
    changes,
  };
}

const folderRow = (id: string, name: string) => ({
  id,
  parent_id: null,
  name,
  color: null,
  sort_order: 0,
  created_at: 0,
});

/** A sync tool such as iCloud Drive replaces the file but keeps the sender's mtime. */
async function replaceKeepingMtime(path: string, text: string): Promise<void> {
  const before = await stat(path);
  await writeFile(path, text);
  await utimes(path, before.atime, before.mtime);
}
describe.skipIf(!nativeAvailable())("portable index reconciliation", () => {
  it("rebuilds attachment metadata, organization, notes and readiness into a fresh index", async () => {
    const f = await fixture();
    expect(await f.scan()).toMatchObject({ updated: 1, total: 1 });
    const save = f.db.select().from(saves).get();
    expect(save).toMatchObject({
      status: "complete",
      rating: 4,
      rotate: 90,
      files: [{ mimeType: "image/png", width: 20, height: 10 }],
      notes: "Review",
      publishedAt: new Date("2018-01-02T00:00:00Z"),
    });
    expect(f.db.select().from(saveFolders).all()).toEqual([
      { saveId: "image", folderId: "folder" },
    ]);
    expect(await f.scan()).toMatchObject({ updated: 0, total: 1 });
  });
  it("detects in-place metadata edits even when the item directory timestamp does not change", async () => {
    const f = await fixture();
    await f.scan();
    const before = await stat(f.directory);
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, title: "Changed" }),
    );
    const future = new Date(Date.now() + 1000);
    await utimes(f.path, future, future);
    await utimes(f.directory, before.atime, before.mtime);
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saves).get()?.title).toBe("Changed");
  });
  it("marks missing originals as failed and retries an SQL failure without a permanent scan stamp", async () => {
    const f = await fixture();
    await rm(join(f.directory, "photo.png"));
    f.raw.exec(
      "create trigger fail_scan before insert on save_folders begin select raise(abort,'injected failure'); end",
    );
    expect((await f.scan()).updated).toBe(0);
    expect(f.db.select().from(saves).all()).toEqual([]);
    expect(f.db.select().from(libraryScan).all()).toEqual([]);
    f.raw.exec("drop trigger fail_scan");
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saves).get()?.status).toBe("failed");
  });
  it("marks a row failed when its record and originals are both gone", async () => {
    const f = await fixture();
    await f.scan();
    expect(f.db.select().from(saves).get()?.status).toBe("complete");
    await rm(f.path);
    await rm(join(f.directory, "photo.png"));
    const future = new Date(Date.now() + 5000);
    await utimes(f.directory, future, future);
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saves).get()?.status).toBe("failed");
    expect((await f.scan()).updated).toBe(0);
  });
  it("marks a save failed when its folder disappears so enrichment will not run", async () => {
    const f = await fixture();
    await f.scan();
    f.db
      .insert(tasks)
      .values({
        id: "completed-harvest",
        saveId: "image",
        source: "local",
        op: "harvest_metadata",
        status: "done",
      })
      .run();
    expect(f.db.select().from(saves).get()?.status).toBe("complete");
    await rm(f.directory, { recursive: true });
    const missing = await f.scan();
    expect(missing.missingFiles).toEqual([{ id: "image", title: "Original" }]);
    expect(f.db.select().from(saves).get()?.status).toBe("failed");
    expect((await f.scan()).missingFiles).toEqual([
      { id: "image", title: "Original" },
    ]);

    await mkdir(f.directory, { recursive: true });
    await writeFile(f.path, JSON.stringify(f.metadata));
    await writeFile(join(f.directory, "photo.png"), "data");
    const restored = await f.scan();
    expect(f.db.select().from(saves).get()?.status).toBe("complete");
    expect(restored.missingFiles).toEqual([]);
  });
  it("does not hide a pipeline refresh failure when old originals are present", async () => {
    const f = await fixture();
    await f.scan();
    f.db
      .insert(tasks)
      .values({
        id: "refresh-harvest",
        saveId: "image",
        source: "local",
        op: "harvest_metadata",
        status: "dead",
        lastError: "TransientError: web fetch 429",
      })
      .run();
    f.db
      .update(saves)
      .set({ status: "failed" })
      .where(eq(saves.id, "image"))
      .run();
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, title: "Renamed" }),
    );
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saves).get()?.status).toBe("failed");
  });

  it("keeps a row complete when only its record is gone but its originals remain", async () => {
    const f = await fixture();
    await f.scan();
    await rm(f.path);
    const future = new Date(Date.now() + 5000);
    await utimes(f.directory, future, future);
    expect((await f.scan()).updated).toBe(0);
    expect(f.db.select().from(saves).get()?.status).toBe("complete");
  });
  it("reads a record a sync tool replaced with the same mtime and size", async () => {
    const f = await fixture();
    f.raw.exec("insert into folders(id,name) values('other1','Elsewhere')");
    await f.scan();
    await replaceKeepingMtime(
      f.path,
      JSON.stringify({ ...f.metadata, folderIds: ["other1"] }),
    );
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saveFolders).all()).toEqual([
      { saveId: "image", folderId: "other1" },
    ]);
    expect((await f.scan()).updated).toBe(0);
  });

  it("files a Save into a Folder whose record arrived before the Folder did", async () => {
    const f = await fixture();
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, folderIds: ["folder", "later"] }),
    );
    await f.scan();
    expect(f.db.select().from(saveFolders).all()).toEqual([
      { saveId: "image", folderId: "folder" },
    ]);

    writeBundleJson(join(f.root, "organization.json"), {
      folders: [folderRow("folder", "References"), folderRow("later", "New")],
      folderMetadata: [],
      views: [],
    });
    await f.changed([], true);
    expect(
      f.db
        .select()
        .from(saveFolders)
        .all()
        .map((row) => row.folderId)
        .sort(),
    ).toEqual(["folder", "later"]);
    expect(f.actions.map((action) => action.modelName)).toContain(
      "save_folder",
    );
  });

  it("files a Save again on the next launch once its Folder is in the index", async () => {
    const f = await fixture();
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, folderIds: ["folder", "later"] }),
    );
    await f.scan();
    f.raw.exec("insert into folders(id,name) values('later','New')");
    expect((await f.scan()).updated).toBe(1);
    expect(f.db.select().from(saveFolders).all()).toHaveLength(2);
  });

  it("applies a Trash change synced from another Mac while Pond runs", async () => {
    const f = await fixture();
    await f.scan();
    f.actions.length = 0;
    await replaceKeepingMtime(
      f.path,
      JSON.stringify({ ...f.metadata, deletedAt: "2021-01-01T00:00:00.000Z" }),
    );
    expect(await f.changed(["image"])).toBe(1);
    expect(f.db.select().from(saves).get()?.deletedAt).toEqual(
      new Date("2021-01-01T00:00:00.000Z"),
    );
    expect(f.actions).toMatchObject([
      { modelName: "save", modelId: "image", action: "U" },
    ]);
  });

  it("removes a tag another Mac deleted while Pond runs", async () => {
    const f = await fixture();
    f.raw.exec(
      "insert into tags(id,name) values ('t1','Design'),('t2','junk')",
    );
    writeTagsBundle(f.db, f.root);
    writeBundleJson(join(f.root, "tags.json"), {
      tags: [
        {
          id: "t1",
          name: "Design",
          description: null,
          starred: false,
          archived: false,
          lastUsedAt: null,
          usageCount: 0,
          createdAt: 1,
        },
      ],
      groups: [],
      members: [],
    });
    await applyLibraryChanges(f.runtime, {
      saves: new Set(),
      organization: false,
      tags: true,
    });
    expect(f.raw.prepare("select id from tags").all()).toEqual([{ id: "t1" }]);
    expect(f.actions).toMatchObject([
      { modelName: "tag", modelId: "tags", action: "U", data: null },
      {
        modelName: "tag_group_member",
        modelId: "tags",
        action: "U",
        data: null,
      },
    ]);
  });

  it("reloads tags.json during a full Library rescan", async () => {
    const f = await fixture();
    f.raw.exec(
      "insert into tags(id,name) values ('t1','Design'),('t2','junk')",
    );
    writeTagsBundle(f.db, f.root);
    writeBundleJson(join(f.root, "tags.json"), {
      tags: [
        {
          id: "t1",
          name: "Design",
          description: null,
          starred: false,
          archived: false,
          lastUsedAt: null,
          usageCount: 0,
          createdAt: 1,
        },
      ],
      groups: [],
      members: [],
    });
    await f.scan();
    expect(f.raw.prepare("select id from tags").all()).toEqual([{ id: "t1" }]);
    expect(
      f.actions.filter(
        (action) =>
          action.modelName === "tag" || action.modelName === "tag_group_member",
      ),
    ).toMatchObject([
      { modelName: "tag", modelId: "tags", action: "U", data: null },
      {
        modelName: "tag_group_member",
        modelId: "tags",
        action: "U",
        data: null,
      },
    ]);
  });

  it("finishes a tag reload before an interrupted scan stops", async () => {
    const f = await fixture();
    f.raw.exec(
      "insert into tags(id,name) values ('t1','Design'),('t2','junk')",
    );
    writeTagsBundle(f.db, f.root);
    const synced = { description: null, starred: false, archived: false };
    const unused = { lastUsedAt: null, usageCount: 0, createdAt: 1 };
    writeBundleJson(join(f.root, "tags.json"), {
      tags: [
        { id: "t1", name: "Layout", ...synced, ...unused },
        { id: "t3", name: "Type", ...synced, ...unused },
      ],
      groups: [],
      members: [],
    });
    const controller = new AbortController();
    const stopped = reconcileLibraryIndex({
      ...f.runtime,
      signal: controller.signal,
      changed: (action) => {
        f.actions.push(action);
        controller.abort(new Error("stopped"));
      },
    });
    await expect(stopped).rejects.toThrow("stopped");

    const tags = () =>
      f.raw.prepare("select id, name from tags where id like 't_'").all();
    const reloaded = [
      { id: "t1", name: "Layout" },
      { id: "t3", name: "Type" },
    ];
    expect(tags()).toEqual(reloaded);
    expect(f.actions.map((action) => action.modelName)).toEqual([
      "tag",
      "tag_group_member",
    ]);
    expect(f.db.select().from(saves).all()).toEqual([]);

    await f.scan();
    expect(tags()).toEqual(reloaded);
    expect(f.db.select().from(saves).all()).toHaveLength(1);
    expect(
      f.actions.filter((action) => action.modelName === "tag_group_member"),
    ).toHaveLength(1);
  });

  it("emits refetch actions when another process already hydrated tags.json into SQLite", async () => {
    const f = await fixture();
    f.raw.exec("insert into tags(id,name,created_at) values ('t1','Navy',1)");
    writeBundleJson(join(f.root, "tags.json"), {
      tags: [
        {
          id: "t1",
          name: "Navy",
          description: null,
          starred: false,
          archived: false,
          lastUsedAt: null,
          usageCount: 0,
          createdAt: 1,
        },
      ],
      groups: [],
      members: [],
    });
    await applyLibraryChanges(f.runtime, {
      saves: new Set(),
      organization: false,
      tags: true,
    });
    expect(f.actions).toMatchObject([
      { modelName: "tag", modelId: "tags", action: "U", data: null },
      {
        modelName: "tag_group_member",
        modelId: "tags",
        action: "U",
        data: null,
      },
    ]);
  });

  it("handles large tag reloads with two refetch actions", async () => {
    const f = await fixture();
    const tags = Array.from({ length: 1500 }, (_, i) => ({
      id: `t${i}`,
      name: `Tag ${i}`,
      description: null,
      starred: false,
      archived: false,
      lastUsedAt: null,
      usageCount: 0,
      createdAt: 1,
    }));
    writeBundleJson(join(f.root, "tags.json"), {
      tags,
      groups: [],
      members: [],
    });
    await applyLibraryChanges(f.runtime, {
      saves: new Set(),
      organization: false,
      tags: true,
    });
    expect(f.raw.prepare("select count(*) as n from tags").get()).toEqual({
      n: 1500,
    });
    expect(f.actions).toMatchObject([
      { modelName: "tag", modelId: "tags", action: "U", data: null },
      {
        modelName: "tag_group_member",
        modelId: "tags",
        action: "U",
        data: null,
      },
    ]);
  });

  it("adds a Save created on another Mac while Pond runs", async () => {
    const f = await fixture();
    await f.scan();
    const directory = join(f.root, "items", "other.info");
    await mkdir(directory, { recursive: true });
    await writeFile(
      join(directory, "info.json"),
      JSON.stringify({ ...f.metadata, id: "other", sourceId: "other" }),
    );
    await writeFile(join(directory, "photo.png"), "data");
    expect(await f.changed(["other"])).toBe(1);
    expect(
      f.db
        .select({ id: saves.id })
        .from(saves)
        .where(eq(saves.id, "other"))
        .get(),
    ).toEqual({ id: "other" });
  });

  it("ignores a record Pond wrote itself", async () => {
    const f = await fixture();
    await f.scan();
    f.actions.length = 0;
    await writeFolderMemberships("image", ["folder"], f.directory);
    expect(await f.changed(["image"])).toBe(0);
    expect(f.actions).toEqual([]);
  });

  it("still reads a newer record after Pond writes its own change into it", async () => {
    const f = await fixture();
    f.raw.exec("insert into folders(id,name) values('other1','Elsewhere')");
    await f.scan();
    await replaceKeepingMtime(
      f.path,
      JSON.stringify({ ...f.metadata, deletedAt: "2021-01-01T00:00:00.000Z" }),
    );
    await writeFolderMemberships("image", ["other1"], f.directory);
    expect(await f.changed(["image"])).toBe(1);
    expect(f.db.select().from(saves).get()?.deletedAt).toEqual(
      new Date("2021-01-01T00:00:00.000Z"),
    );
    expect(f.db.select().from(saveFolders).all()).toEqual([
      { saveId: "image", folderId: "other1" },
    ]);
  });
  it("keeps newer synced fields when this Mac rewrites a record from its stale row", async () => {
    const f = await fixture();
    await f.scan();
    const stale = f.db.select().from(saves).get();
    if (!stale) throw new Error("expected the scanned Save");
    const newer = {
      ...f.metadata,
      tags: ["Design", "Synced"],
      folderIds: ["folder", "elsewhere"],
      deletedAt: "2021-01-01T00:00:00.000Z",
      notes: "Edited on the other Mac",
    };
    await writeFile(f.path, JSON.stringify(newer));
    const disk = await readFile(f.path, "utf8");
    expect(isForeignInfo(f.path, disk)).toBe(true);

    const patch = { title: "Harvested title", width: 40 };
    const merged = mergeIntoNewerInfo(
      StoredInfoDocSchema.parse(JSON.parse(disk)),
      { ...stale, ...patch },
      personFieldsIn(patch),
    );
    expect(merged).toMatchObject({
      title: "Harvested title",
      width: 40,
      tags: ["Design", "Synced"],
      folderIds: ["folder", "elsewhere"],
      deletedAt: "2021-01-01T00:00:00.000Z",
      notes: "Edited on the other Mac",
    });
  });

  it("drops a trashed Save that another computer emptied from Trash", async () => {
    const f = await fixture();
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, deletedAt: "2021-01-01T00:00:00Z" }),
    );
    await f.scan();
    expect(f.db.select().from(saves).get()?.deletedAt).not.toBeNull();
    await rm(f.directory, { recursive: true });
    f.changes.length = 0;

    expect((await f.scan()).missingFiles).toEqual([]);
    expect(f.db.select().from(saves).all()).toEqual([]);
    expect(f.db.select().from(saveFolders).all()).toEqual([]);
    expect(f.db.select().from(libraryScan).all()).toEqual([]);
    expect(f.changes).toMatchObject([
      { modelName: "save", modelId: "image", action: "D" },
    ]);
  });

  it("drops a purged Save whose folder holds only a late enrichment, and removes the folder", async () => {
    const f = await fixture();
    await f.scan();
    f.db
      .insert(deletedSourceIds)
      .values({ source: "local", sourceId: "image" })
      .run();
    await rm(f.directory, { recursive: true });
    await mkdir(f.directory);
    await writeFile(join(f.directory, "enrichment.json"), "{}");

    await f.scan();
    expect(f.db.select().from(saves).all()).toEqual([]);
    expect(await readdir(join(f.root, "items"))).toEqual([]);
  });

  it("drops a purged Save whose folder holds only a late vector and a sync tool's copy of it", async () => {
    const f = await fixture();
    await f.scan();
    f.db
      .insert(deletedSourceIds)
      .values({ source: "local", sourceId: "image" })
      .run();
    await rm(f.directory, { recursive: true });
    await mkdir(f.directory);
    await writeFile(join(f.directory, "embedding.json"), "{}");
    await writeFile(join(f.directory, "embedding 2.json"), "{}");

    await f.scan();
    expect(f.db.select().from(saves).all()).toEqual([]);
    expect(await readdir(join(f.root, "items"))).toEqual([]);
  });

  it("keeps a trashed Save whose only original is named like a copy of the vector file", async () => {
    const f = await fixture();
    const [cover] = f.metadata.files;
    await rm(join(f.directory, "photo.png"), { force: true });
    await writeFile(join(f.directory, "embedding (1).json"), "data");
    await writeFile(
      f.path,
      JSON.stringify({
        ...f.metadata,
        deletedAt: "2021-01-01T00:00:00Z",
        files: [{ ...cover, path: "embedding (1).json" }],
      }),
    );
    await f.scan();
    await rm(f.path);

    await f.scan();
    expect(f.db.select().from(saves).get()?.id).toBe("image");
    expect(await readdir(f.directory)).toEqual(["embedding (1).json"]);
  });

  it("keeps a trashed Save whose record is gone but whose originals remain", async () => {
    const f = await fixture();
    await writeFile(
      f.path,
      JSON.stringify({ ...f.metadata, deletedAt: "2021-01-01T00:00:00Z" }),
    );
    await f.scan();
    await rm(f.path);

    await f.scan();
    expect(f.db.select().from(saves).get()?.id).toBe("image");
  });

  it("keeps a trashed Save the scan has never seen on disk", async () => {
    const f = await fixture();
    f.db
      .insert(saves)
      .values({
        id: "queued",
        source: "web",
        sourceId: "queued",
        url: "https://example.com",
        status: "ingesting",
        deletedAt: new Date(),
      })
      .run();

    await f.scan();
    expect(f.db.select({ id: saves.id }).from(saves).all()).toEqual(
      expect.arrayContaining([{ id: "queued" }, { id: "image" }]),
    );
  });
});

/** One post saved by two computers that share a Library, before either indexed the other's copy. */
async function sharedLibrary() {
  const root = await mkdtemp(join(tmpdir(), "pond-scan-shared-"));
  roots.push(root);
  async function writeCopy(id: string, savedAt: string, tags: Array<string>) {
    const directory = join(root, "items", `${id}.info`);
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, "photo.jpg"), "data");
    await writeFile(
      join(directory, "info.json"),
      JSON.stringify({
        schema: 3,
        id,
        source: "twitter",
        sourceId: "1900",
        url: "https://x.com/pond/status/1900",
        title: "A post",
        tags,
        folderIds: [],
        files: [{ kind: "image", path: "photo.jpg", sha256: id, size: 4 }],
        savedAt,
        createdAt: savedAt,
      }),
    );
  }
  function computer() {
    const raw = new Database(":memory:");
    opened.push(raw);
    initializePondSchema(raw, () => false);
    const db = wrapSqlite(raw);
    const reports: Array<DuplicateCopies> = [];
    const runtime = {
      root,
      db,
      mutate: createMutationQueue().run,
      changed() {},
      async duplicates(report: DuplicateCopies) {
        reports.push(report);
      },
    };
    const keys = () =>
      Object.fromEntries(
        db
          .select({ id: saves.id, sourceId: saves.sourceId })
          .from(saves)
          .all()
          .map((row) => [row.id, row.sourceId]),
      );
    return {
      raw,
      db,
      reports,
      keys,
      scan: () => reconcileLibraryIndex(runtime),
      /** Stops as soon as the scan has indexed one Save. */
      stoppedScan() {
        const controller = new AbortController();
        return reconcileLibraryIndex({
          ...runtime,
          signal: controller.signal,
          changed: () => controller.abort(new Error("stopped")),
        });
      },
      indexUnseen: () => indexUnseenLibraryItems(runtime),
    };
  }
  return { root, writeCopy, computer };
}

describe.skipIf(!nativeAvailable())("one post saved on two computers", () => {
  it("indexes the later copy as a Duplicate instead of failing on every scan", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", ["Design"]);
    const mac = library.computer();
    await mac.scan();
    await library.writeCopy("second", "2026-11-02T00:00:00Z", ["Type"]);

    expect(await mac.scan()).toMatchObject({ updated: 1, total: 2 });
    expect(mac.keys()).toEqual({
      first: "1900",
      second: duplicateSourceId("1900", "second"),
    });
    expect(mac.reports.at(-1)).toEqual({
      pairs: [["first", "second"]],
      found: true,
    });

    expect(await mac.scan()).toMatchObject({ updated: 0, total: 2 });
    expect(mac.reports.at(-1)).toEqual({
      pairs: [["first", "second"]],
      found: false,
    });
  });

  it("reports a copy found before the scan was stopped, and reads the rest next time", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    await library.writeCopy("second", "2026-11-02T00:00:00Z", []);
    await library.writeCopy("third", "2026-11-03T00:00:00Z", []);

    await expect(mac.stoppedScan()).rejects.toThrow("stopped");
    expect(Object.keys(mac.keys())).toHaveLength(2);
    expect(mac.reports.at(-1)).toMatchObject({ found: true });

    expect(await mac.scan()).toMatchObject({ updated: 1, total: 3 });
    expect(Object.keys(mac.keys()).toSorted()).toEqual([
      "first",
      "second",
      "third",
    ]);
  });

  it("keeps the post's Source ID on the copy saved first, whichever copy a computer indexed first", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("from-a", "2026-11-01T00:00:00Z", []);
    const a = library.computer();
    await a.scan();
    await library.writeCopy("from-b", "2026-11-02T00:00:00Z", []);
    const b = library.computer();
    await b.indexUnseen();
    await a.scan();

    expect(b.keys()).toEqual(a.keys());
    expect(a.keys()).toEqual({
      "from-a": "1900",
      "from-b": duplicateSourceId("1900", "from-b"),
    });
  });

  it("moves the Source ID to the copy saved first when it arrives after the later one", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("from-b", "2026-11-02T00:00:00Z", []);
    const b = library.computer();
    await b.scan();
    await library.writeCopy("from-a", "2026-11-01T00:00:00Z", []);

    await b.scan();

    expect(b.keys()).toEqual({
      "from-a": "1900",
      "from-b": duplicateSourceId("1900", "from-b"),
    });
    expect(b.reports.at(-1)?.pairs).toEqual([["from-a", "from-b"]]);
  });

  it("pairs both copies as an exact Duplicate", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    await library.writeCopy("second", "2026-11-02T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();

    const found = sourceMatches(loadLibrarySaves(mac.raw, null), () => null);

    expect(found).toEqual([
      {
        ids: ["first", "second"],
        save: { matcher: "source", source: "twitter", sourceId: "1900" },
      },
    ]);
  });

  it("gives the Source ID back to the remaining copy once the other leaves the index", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    await library.writeCopy("second", "2026-11-02T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    mac.raw.exec("delete from saves where id = 'first'");
    await rm(join(library.root, "items", "first.info"), { recursive: true });

    await mac.scan();

    expect(mac.keys()).toEqual({ second: "1900" });
    expect(mac.reports.at(-1)).toEqual({ pairs: [], found: false });
  });

  it("indexes only item folders the index has never seen", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    await library.writeCopy("second", "2026-11-02T00:00:00Z", []);

    expect(await mac.indexUnseen()).toBe(1);
    expect(await mac.indexUnseen()).toBe(0);
    expect(mac.db.select().from(libraryScan).all()).toHaveLength(2);
  });

  it("indexes an item folder that reappears after its Save left the index", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    mac.raw.exec("delete from saves where id = 'first'");

    expect(await mac.indexUnseen()).toBe(1);
    expect(mac.keys()).toEqual({ first: "1900" });
  });

  it("reads an unchanged record again on a full scan once its Save left the index", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    mac.raw.exec("delete from saves where id = 'first'");

    expect(await mac.scan()).toMatchObject({ updated: 1, total: 1 });
    expect(mac.keys()).toEqual({ first: "1900" });
  });

  it("forgets scan state for Saves that left both the index and the Library", async () => {
    const library = await sharedLibrary();
    await library.writeCopy("first", "2026-11-01T00:00:00Z", []);
    await library.writeCopy("second", "2026-11-02T00:00:00Z", []);
    const mac = library.computer();
    await mac.scan();
    mac.raw.exec("delete from saves where id = 'first'");
    await rm(join(library.root, "items", "first.info"), { recursive: true });

    await mac.scan();

    expect(
      mac.db.select({ id: libraryScan.itemId }).from(libraryScan).all(),
    ).toEqual([{ id: "second" }]);
  });
});
