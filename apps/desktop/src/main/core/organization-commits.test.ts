import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncAction } from "@pond/schema/db";
import { saveFolders } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { readBundleJson, writeBundleJson } from "../lib/library-config";
import { invalidatePaths, libraryRoot, resolvePaths, saveDir } from "../paths";
import {
  executeBatch,
  registerSyncActionListener,
  withMutationScope,
} from "./executor";
import { getFolderMetadata, setFolderMetadata } from "./folder-metadata";
import { createFolder, deleteFolder, listFolders } from "./folders";
import { OrganizationBundleSchema } from "./organization-bundle";
import { flushPortableMetadata } from "./portable-metadata";
import { createView, listViews } from "./saved-views";
import { applyLibraryChanges, reconcileLibraryIndex } from "./scan";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function organizationFile(): string {
  return join(libraryRoot(), "organization.json");
}

function readOrganization() {
  return OrganizationBundleSchema.parse(
    readBundleJson(organizationFile())?.data,
  );
}

function fileNames(): Array<string> {
  return readOrganization()
    .folders.map((folder) => folder.name)
    .sort();
}

async function indexNames(): Promise<Array<string>> {
  return (await listFolders()).map((folder) => folder.name).sort();
}

const remoteFolder = {
  id: "remote",
  parent_id: null,
  name: "remote",
  color: "blue",
  sort_order: 9,
  created_at: 1,
};

const remoteView = {
  id: "remote-view",
  name: "Remote view",
  kind: "saved_view" as const,
  parent_id: null,
  question: null,
  query: '{"combinator":"and","rules":[]}',
  sort_key: "savedAt",
  sort_dir: "desc",
  layout: null,
  sort_order: 0,
  created_at: 1,
};

/** Writes `organization.json` as another Mac would, with no watcher running to apply it. */
function addRemoteFolder(): void {
  const data = readOrganization();
  writeBundleJson(organizationFile(), {
    ...data,
    folders: [...data.folders, remoteFolder],
  });
}

const refetch = [
  { modelName: "folder", modelId: "organization", action: "U", data: null },
  { modelName: "saved_view", modelId: "organization", action: "U", data: null },
];

describe.skipIf(!nativeSqliteAvailable())(
  "edits while a synced organization.json waits",
  () => {
    let dir = "";
    let actions: Array<SyncAction> = [];
    let stopListening: (() => void) | undefined;

    beforeEach(async () => {
      dir = mkdtempSync(join(tmpdir(), "pond-organization-commits-"));
      app.setPath("userData", dir);
      invalidatePaths();
      resolvePaths(join(dir, "Folders.pond"));
      await createFolder({ name: "first" });
      actions = [];
      stopListening = registerSyncActionListener((action) =>
        actions.push(action),
      );
    });

    afterEach(() => {
      stopListening?.();
      closeDb();
      invalidatePaths();
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (error) {
        if (process.platform !== "win32") throw error;
      }
    });

    async function scanRuntime() {
      return {
        db: await getDb(),
        root: libraryRoot(),
        mutate: withMutationScope,
        changed: (action: SyncAction) => {
          actions.push(action);
        },
      };
    }

    it("keeps a folder another Mac added", async () => {
      addRemoteFolder();

      await createFolder({ name: "local" });

      expect(await indexNames()).toEqual(["first", "local", "remote"]);
      expect(fileNames()).toEqual(["first", "local", "remote"]);
      expect(actions).toMatchObject([
        ...refetch,
        { modelName: "folder", action: "I" },
      ]);
    });

    it("keeps a saved view another Mac added when a view is created here", async () => {
      writeBundleJson(organizationFile(), {
        ...readOrganization(),
        views: [remoteView],
      });

      await createView({ name: "Local view" });

      expect((await listViews()).map((view) => view.name).sort()).toEqual([
        "Local view",
        "Remote view",
      ]);
      expect(readOrganization().views).toHaveLength(2);
    });

    it("doesn't bring back a folder another Mac deleted", async () => {
      writeBundleJson(organizationFile(), {
        ...readOrganization(),
        folders: [],
      });

      await createFolder({ name: "local" });

      expect(await indexNames()).toEqual(["local"]);
      expect(fileNames()).toEqual(["local"]);
    });

    it("moves a synced folder to the top level when its parent is deleted here", async () => {
      const [first] = await listFolders();
      if (!first) throw new Error("missing folder");
      const data = readOrganization();
      writeBundleJson(organizationFile(), {
        ...data,
        folders: [...data.folders, { ...remoteFolder, parent_id: first.id }],
      });

      await deleteFolder(first.id);

      expect(await listFolders()).toMatchObject([
        { id: "remote", parentId: null },
      ]);
      expect(readOrganization().folders).toMatchObject([
        { id: "remote", parent_id: null },
      ]);
    });

    it("keeps a synced folder when a folder's description changes", async () => {
      const [first] = await listFolders();
      if (!first) throw new Error("missing folder");
      addRemoteFolder();

      expect(
        await setFolderMetadata(first.id, {
          description: "Notes",
          externalLink: null,
        }),
      ).toEqual({ ok: true });

      expect((await getFolderMetadata(first.id)).description).toBe("Notes");
      expect(await indexNames()).toEqual(["first", "remote"]);
      expect(fileNames()).toEqual(["first", "remote"]);
      expect(actions).toMatchObject(refetch);
    });

    it("keeps a synced folder when a Library is backed up or renamed", async () => {
      addRemoteFolder();
      const synced = readFileSync(organizationFile(), "utf8");

      await flushPortableMetadata();

      expect(readFileSync(organizationFile(), "utf8")).toBe(synced);
    });

    it("writes a missing or unreadable file back before a backup", async () => {
      rmSync(organizationFile());
      await flushPortableMetadata();
      expect(fileNames()).toEqual(["first"]);

      await writeFile(organizationFile(), "{");
      await flushPortableMetadata();
      expect(fileNames()).toEqual(["first"]);
    });

    it("leaves the synced file for the next edit when a batch fails", async () => {
      addRemoteFolder();

      await expect(
        executeBatch([
          {
            kind: "create",
            model: "folder",
            id: "local",
            data: { id: "local", name: "local" },
          },
          {
            kind: "create",
            model: "tag_group_member",
            id: "missing:missing",
            data: { tagId: "missing", groupId: "missing", sortOrder: 0 },
          },
        ]),
      ).rejects.toThrow();
      expect(await indexNames()).toEqual(["first"]);
      expect(fileNames()).toEqual(["first", "remote"]);
      expect(actions).toEqual([]);

      const [first] = await listFolders();
      if (!first) throw new Error("missing folder");
      await deleteFolder(first.id);
      expect(await indexNames()).toEqual(["remote"]);
      expect(fileNames()).toEqual(["remote"]);
    });

    it("files a Save that waited for a folder an edit here applied first", async () => {
      mkdirSync(saveDir("image"), { recursive: true });
      await writeFile(
        join(saveDir("image"), "info.json"),
        JSON.stringify({
          schema: 3,
          id: "image",
          source: "local",
          sourceId: "image",
          url: "pond:image",
          title: "Original",
          tags: [],
          folderIds: ["remote"],
          coverIndex: 0,
          files: [],
          savedAt: "2020-01-02T00:00:00Z",
          createdAt: "2019-01-02T00:00:00Z",
        }),
      );
      const runtime = await scanRuntime();
      await applyLibraryChanges(runtime, {
        saves: new Set(["image"]),
        organization: false,
      });
      expect(runtime.db.select().from(saveFolders).all()).toEqual([]);

      addRemoteFolder();
      await createFolder({ name: "local" });
      await applyLibraryChanges(runtime, {
        saves: new Set(),
        organization: true,
      });

      expect(runtime.db.select().from(saveFolders).all()).toEqual([
        { saveId: "image", folderId: "remote" },
      ]);
    });

    it("applies a synced file during a full rescan", async () => {
      addRemoteFolder();

      await reconcileLibraryIndex(await scanRuntime());

      expect(await indexNames()).toEqual(["first", "remote"]);
      expect(actions).toMatchObject(refetch);
    });
  },
);
