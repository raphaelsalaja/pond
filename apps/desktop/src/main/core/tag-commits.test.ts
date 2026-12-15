import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SyncAction } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../db";
import { writeBundleJson } from "../lib/library-config";
import { invalidatePaths, libraryRoot, resolvePaths } from "../paths";
import { executeBatch, registerSyncActionListener } from "./executor";
import { createTag, deleteTag, listTags } from "./tags";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const WireTag = z.looseObject({ id: z.string(), name: z.string() });
const TagsFile = z.object({
  data: z.object({
    tags: z.array(WireTag),
    groups: z.array(z.json()),
    members: z.array(z.json()),
  }),
});

function tagsFile(): string {
  return join(libraryRoot(), "tags.json");
}

function readTagsFile() {
  return TagsFile.parse(JSON.parse(readFileSync(tagsFile(), "utf8"))).data;
}

function fileNames(): Array<string> {
  return readTagsFile()
    .tags.map((tag) => tag.name)
    .sort();
}

async function indexNames(): Promise<Array<string>> {
  return (await listTags()).map((tag) => tag.name).sort();
}

/** Writes `tags.json` as another Mac would, with no watcher running to apply it. */
function syncFromAnotherMac(
  edit: (
    tags: Array<z.infer<typeof WireTag>>,
  ) => Array<z.infer<typeof WireTag>>,
): void {
  const data = readTagsFile();
  writeBundleJson(tagsFile(), { ...data, tags: edit(data.tags) });
}

const remoteTag = {
  id: "remote",
  name: "remote",
  description: "From the other Mac",
  starred: true,
  archived: false,
  lastUsedAt: null,
  usageCount: 0,
  createdAt: 1,
};

describe.skipIf(!nativeSqliteAvailable())(
  "tag edits while a synced tags.json waits",
  () => {
    let dir = "";
    let actions: Array<SyncAction> = [];
    let stopListening: (() => void) | undefined;

    beforeEach(async () => {
      dir = mkdtempSync(join(tmpdir(), "pond-tag-commits-"));
      app.setPath("userData", dir);
      invalidatePaths();
      resolvePaths(join(dir, "Tags.pond"));
      await createTag({ name: "first" });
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

    it("keeps a tag another Mac added", async () => {
      syncFromAnotherMac((tags) => [...tags, remoteTag]);

      await createTag({ name: "local" });

      expect(await indexNames()).toEqual(["first", "local", "remote"]);
      expect(fileNames()).toEqual(["first", "local", "remote"]);
      expect(readTagsFile().tags.find((tag) => tag.id === "remote")).toEqual(
        remoteTag,
      );
      expect(actions).toMatchObject([
        { modelName: "tag", modelId: "tags", action: "U", data: null },
        {
          modelName: "tag_group_member",
          modelId: "tags",
          action: "U",
          data: null,
        },
        { modelName: "tag", action: "I" },
      ]);
    });

    it("doesn't bring back a tag another Mac deleted", async () => {
      syncFromAnotherMac(() => []);

      await createTag({ name: "local" });

      expect(await indexNames()).toEqual(["local"]);
      expect(fileNames()).toEqual(["local"]);
    });

    it("leaves the synced file for the next edit when a batch fails", async () => {
      syncFromAnotherMac((tags) => [...tags, remoteTag]);

      await expect(
        executeBatch([
          {
            kind: "create",
            model: "tag_group_member",
            id: "remote:missing",
            data: { tagId: "remote", groupId: "missing", sortOrder: 0 },
            meta: { actor: "user", actorReason: "test" },
          },
        ]),
      ).rejects.toThrow();
      expect(await indexNames()).toEqual(["first"]);
      expect(fileNames()).toEqual(["first", "remote"]);
      expect(actions).toEqual([]);

      await deleteTag("first");
      expect(await indexNames()).toEqual(["remote"]);
      expect(fileNames()).toEqual(["remote"]);
    });

    it("applies a synced file once", async () => {
      syncFromAnotherMac((tags) => [...tags, remoteTag]);
      await createTag({ name: "second" });
      actions = [];

      await createTag({ name: "third" });

      expect(actions).toMatchObject([{ modelName: "tag", action: "I" }]);
      const { count } = z
        .object({ count: z.number() })
        .parse(
          (await getDb()).$raw
            .prepare(
              "SELECT count(*) AS count FROM sync_actions WHERE actor_reason = 'library-scan'",
            )
            .get(),
        );
      expect(count).toBe(2);
    });
  },
);
