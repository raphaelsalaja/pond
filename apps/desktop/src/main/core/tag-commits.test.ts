import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { SyncAction } from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../db";
import { writeBundleJson } from "../lib/library-config";
import { invalidatePaths, libraryRoot, resolvePaths } from "../paths";
import { bulkEditSaves } from "./bulk-saves";
import { executeBatch, registerSyncActionListener } from "./executor";
import { addTagsToGroup, createGroup, listGroups } from "./tag-groups";
import {
  createTag,
  createTags,
  deleteTag,
  listTags,
  mergeTags,
  renameTag,
  tagSaveIds,
} from "./tags";
import { recordBatchForUndo, undo } from "./undo";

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

async function createLegacyTags() {
  await createTag({ name: "C" });
  await executeBatch([
    {
      kind: "create",
      model: "tag",
      id: "legacy",
      data: { id: "legacy", name: "C++", usageCount: 0 },
      meta: { actor: "user", actorReason: "test" },
    },
  ]);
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

    it("adds many tags to a group in the order given", async () => {
      await createTags(["second", "third", "fourth", "+"]);
      await createGroup({ name: "Ideas" });
      await addTagsToGroup(["third"], "Ideas");
      actions = [];
      expect(
        await addTagsToGroup(
          ["Fourth", "unknown", "third", "first", "FIRST", " second "],
          "Ideas",
        ),
      ).toEqual({ ok: true, affected: 3 });
      expect((await listGroups())[0]?.tagNames).toEqual([
        "third",
        "fourth",
        "first",
        "second",
      ]);
      expect(actions).toHaveLength(3);
      expect(await indexNames()).toEqual([
        "first",
        "fourth",
        "second",
        "third",
      ]);
      expect(fileNames()).toEqual(await indexNames());
    });

    it("returns consecutive pages of registered tags, including unused ones", async () => {
      await createTag({ name: "second" });
      const first = await listTags({ limit: 1 });
      const next = await listTags({ limit: 1, offset: 1 });
      expect(first).toHaveLength(1);
      expect(next).toHaveLength(1);
      expect([...first, ...next].map((tag) => tag.name).sort()).toEqual([
        "first",
        "second",
      ]);
      expect(await listTags({ limit: 0 })).toEqual([]);
      expect(await listTags({ offset: 2 })).toEqual([]);
    });

    it("keeps registered tag names distinct when adding and removing tags in bulk", async () => {
      const db = await getDb();
      await createLegacyTags();
      db.insert(saves)
        .values({
          id: "one",
          source: "web",
          sourceId: "one",
          url: "https://example.org/one",
          tags: ["C", "C++"],
        })
        .run();
      async function edit(mode: "add" | "remove", tags: Array<string>) {
        await bulkEditSaves(
          { ids: ["one"], operation: { kind: "tags", mode, tags } },
          db,
          async (txs) => {
            await executeBatch(txs);
          },
          recordBatchForUndo,
        );
        return db.select({ tags: saves.tags }).from(saves).get()?.tags;
      }
      expect(await edit("add", ["#Code", "code"])).toEqual([
        "C",
        "C++",
        "Code",
      ]);
      expect(await edit("remove", ["C++"])).toEqual(["C", "Code"]);
      expect(await edit("add", ["C++"])).toEqual(["C", "Code", "C++"]);
      expect(await indexNames()).toEqual(["C", "C++", "Code", "first"]);
      await deleteTag("C++");
      expect(await edit("remove", ["C++"])).toEqual(["C", "Code"]);
    });

    it("previews and edits the exact tag when legacy names normalize alike", async () => {
      const db = await getDb();
      await createLegacyTags();
      for (const [id, tag] of [
        ["one", "C"],
        ["two", "C++"],
      ] as const) {
        db.insert(saves)
          .values({
            id,
            source: "web",
            sourceId: id,
            url: "https://example.org/" + id,
            tags: [tag],
          })
          .run();
      }
      expect(await tagSaveIds("C")).toEqual(["one"]);
      expect(await tagSaveIds("c++")).toEqual(["two"]);
      await renameTag("C++", "Cpp");
      expect(await tagSaveIds("Cpp")).toEqual(["two"]);
      expect(await tagSaveIds("C")).toEqual(["one"]);
      await deleteTag("C++");
      expect(await indexNames()).toEqual(["C", "Cpp", "first"]);
    });

    it.each(["delete", "merge"])(
      "restores group membership on Undo after a tag %s",
      async (edit) => {
        await createTag({ name: "second" });
        await createGroup({ name: "Ideas" });
        await addTagsToGroup(["first", "second"], "Ideas");
        const before = await listGroups();
        expect(before[0]?.tagNames).toEqual(["first", "second"]);

        if (edit === "delete") await deleteTag("first");
        else await mergeTags("first", "second");
        expect(await indexNames()).toEqual(["second"]);
        expect(await undo()).toBe(true);
        expect(await indexNames()).toEqual(["first", "second"]);
        expect(await listGroups()).toEqual(before);
        expect(readTagsFile().members).toHaveLength(2);
      },
    );

    it("keeps a group membership another Mac added before a merge and Undo", async () => {
      await createTag({ name: "second" });
      await createGroup({ name: "Ideas" });
      await addTagsToGroup(["first"], "Ideas");
      const data = readTagsFile();
      const [group] = await listGroups();
      const second = data.tags.find((tag) => tag.name === "second");
      if (!group || !second) throw new Error("Missing tag fixture");
      const member = { tagId: second.id, groupId: group.id, sortOrder: 7 };
      writeBundleJson(tagsFile(), {
        ...data,
        members: [...data.members, member],
      });

      await mergeTags(["first"], "second");
      expect(await undo()).toBe(true);
      expect(readTagsFile().members).toContainEqual(member);
      expect((await listGroups())[0]?.tagNames).toEqual(["first", "second"]);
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
