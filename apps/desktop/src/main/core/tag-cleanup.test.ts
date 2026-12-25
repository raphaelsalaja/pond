import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_PREFS,
  saves,
  tags,
  tagGroupMembers,
  tagGroups,
} from "@pond/schema/db";
import Database from "better-sqlite3";
import { app } from "electron";
import { afterEach, beforeEach, describe, it, expect } from "vitest";
import { z } from "zod";
import { closeDb, getDb } from "../db";
import { agentOperationsForQueries } from "../ipc/queries/agent-operations";
import { tagsQueries } from "../ipc/queries/tags";
import { nativeOperations } from "../native/operations";
import { invalidatePaths, resolvePaths } from "../paths";
import {
  pondOperationCatalog,
  registerPondOperations,
} from "./agent/operations";
import { listGroups } from "./tag-groups";
import { tagSaveIds } from "./tags";
import { clearUndoHistory, undo, redo, canUndo } from "./undo";

function nativeSqliteAvailable() {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function snapshot() {
  const db = await getDb();
  return {
    labels: db.select().from(tags).orderBy(tags.id).all(),
    memberships: db
      .select()
      .from(tagGroupMembers)
      .orderBy(tagGroupMembers.tagId, tagGroupMembers.groupId)
      .all(),
    items: db.select({ tags: saves.tags }).from(saves).orderBy(saves.id).all(),
  };
}

describe.skipIf(!nativeSqliteAvailable())("tag cleanup", () => {
  const original = pondOperationCatalog();
  let directory = "";
  beforeEach(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-tag-cleanup-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    clearUndoHistory();
    const db = await getDb();
    db.insert(tags)
      .values([
        { id: "a", name: "Alpha", starred: true },
        { id: "b", name: "Beta" },
        { id: "c", name: "Keep", description: "Original" },
      ])
      .run();
    db.insert(tagGroups)
      .values([
        { id: "x", name: "One" },
        { id: "y", name: "Two" },
      ])
      .run();
    db.insert(tagGroupMembers)
      .values([
        { tagId: "a", groupId: "x", sortOrder: 1 },
        { tagId: "b", groupId: "x", sortOrder: 2 },
        { tagId: "b", groupId: "y", sortOrder: 4 },
        { tagId: "c", groupId: "y", sortOrder: 9 },
      ])
      .run();
    db.insert(saves)
      .values([
        {
          id: "s1",
          source: "web",
          sourceId: "s1",
          url: "https://example.com/a",
          tags: ["Alpha", "Other", "Beta"],
        },
        {
          id: "s2",
          source: "web",
          sourceId: "s2",
          url: "https://example.com/b",
          tags: ["beta", "Keep", "Alpha"],
        },
      ])
      .run();
  });
  afterEach(() => {
    registerPondOperations(original);
    clearUndoHistory();
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true, maxRetries: 3 });
  });

  it("merges overlapping tags once, retaining the destination and group order", async () => {
    const before = await snapshot();
    expect(
      await tagsQueries["tags.merge"]({
        from: ["Alpha", "Beta", "Keep"],
        to: "Keep",
      }),
    ).toEqual({ ok: true, affected: 4 });
    const after = await snapshot();
    expect(after.items).toEqual([
      { tags: ["Keep", "Other"] },
      { tags: ["Keep"] },
    ]);
    expect(after.labels).toEqual([before.labels[2]]);
    expect(after.memberships).toEqual([
      { tagId: "c", groupId: "x", sortOrder: 1 },
      { tagId: "c", groupId: "y", sortOrder: 9 },
    ]);
    expect(await undo()).toBe(true);
    expect(canUndo()).toBe(false);
    expect(await snapshot()).toEqual(before);
    expect(await redo()).toBe(true);
    expect(await snapshot()).toEqual(after);
  });

  it("previews the distinct Saves the MCP merge will change and keeps exact tag names", async () => {
    const db = await getDb();
    db.insert(tags)
      .values([
        { id: "plain", name: "C" },
        { id: "legacy", name: "C++" },
      ])
      .run();
    db.insert(saves)
      .values({
        id: "target",
        source: "web",
        sourceId: "target",
        url: "https://example.com/c",
        tags: ["C", "C++"],
      })
      .run();
    registerPondOperations({
      libraryId: () => directory,
      operations: agentOperationsForQueries(tagsQueries),
    });
    const ports = nativeOperations(
      async () => ({
        ...DEFAULT_PREFS,
        agent: {
          ...DEFAULT_PREFS.agent,
          mcpAccess: {
            defaults: DEFAULT_PREFS.agent.mcpAccess.defaults,
            libraries: {
              [directory]: {
                ...DEFAULT_PREFS.agent.mcpAccess.defaults,
                edit: true,
              },
            },
          },
        },
      }),
      tagSaveIds,
    );
    const request = {
      operation: "tags.merge",
      arguments: { from: ["Alpha", "Beta", "Keep", "alpha", "C++"], to: "c++" },
    };
    const before = await snapshot();
    const preview = await ports.preview(request);
    expect(preview).toMatchObject({ count: 2, largeSelection: false });
    const { token } = z.object({ token: z.string() }).parse(preview);
    await expect(
      ports.run({ ...request, token, expectedCount: 2 }),
    ).resolves.toEqual({ ok: true, affected: 5 });
    expect((await snapshot()).items).toEqual([
      { tags: ["C++", "Other"] },
      { tags: ["C++"] },
      { tags: ["C", "C++"] },
    ]);
    expect(await undo()).toBe(true);
    expect(canUndo()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it("deletes multiple tags in one undoable step", async () => {
    const before = await snapshot();
    expect(
      await tagsQueries["tags.delete"]({ name: ["alpha", "Beta", "Alpha"] }),
    ).toEqual({ ok: true, affected: 4 });
    expect((await snapshot()).items).toEqual([
      { tags: ["Other"] },
      { tags: ["Keep"] },
    ]);
    expect(await undo()).toBe(true);
    expect(canUndo()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it("reuses the first source for a new target and restores it on undo", async () => {
    const before = await snapshot();
    await tagsQueries["tags.merge"]({
      from: ["Alpha", "Beta"],
      to: "Combined",
    });
    expect((await snapshot()).labels[0]).toMatchObject({
      name: "Combined",
      starred: true,
      id: "a",
    });
    expect(await undo()).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it("never deletes a similarly named tag when a legacy name is retried", async () => {
    const db = await getDb();
    db.insert(tags)
      .values([
        { id: "plain", name: "C" },
        { id: "legacy", name: "C++" },
      ])
      .run();
    await tagsQueries["tags.delete"]({ name: "C++" });
    expect(await tagsQueries["tags.delete"]({ name: "C++" })).toEqual({
      ok: true,
      affected: 0,
    });
    expect((await snapshot()).labels.map((tag) => tag.name)).toContain("C");
  });

  it("distinguishes registered case variants even when both are selected", async () => {
    const db = await getDb();
    db.insert(tags).values({ id: "d", name: "alpha" }).run();
    db.insert(tagGroupMembers)
      .values({ tagId: "d", groupId: "y", sortOrder: 5 })
      .run();
    db.insert(saves)
      .values({
        id: "s3",
        source: "web",
        sourceId: "s3",
        url: "https://example.com/lower",
        tags: ["alpha"],
      })
      .run();
    db.insert(saves)
      .values({
        id: "s4",
        source: "web",
        sourceId: "s4",
        url: "https://example.com/upper",
        tags: ["ALPHA"],
      })
      .run();
    const before = await snapshot();
    const from = ["Alpha", "alpha"];
    expect(await tagSaveIds(from)).toEqual(["s1", "s2", "s3", "s4"]);
    await tagsQueries["tags.delete"]({ name: from });
    expect((await snapshot()).items[3]?.tags).toEqual([]);
    expect((await snapshot()).labels.map((tag) => tag.name)).toEqual([
      "Beta",
      "Keep",
    ]);
    expect(await undo()).toBe(true);
    expect(await snapshot()).toEqual(before);

    expect(await tagSaveIds(from, "Alpha")).toEqual(["s3"]);
    await tagsQueries["tags.merge"]({ from, to: "Alpha" });
    const merged = await snapshot();
    expect(merged.items).toEqual([
      ...before.items.slice(0, 2),
      { tags: ["Alpha"] },
      { tags: ["ALPHA"] },
    ]);
    expect(merged.memberships).toContainEqual({
      tagId: "a",
      groupId: "y",
      sortOrder: 5,
    });
    expect(await undo()).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it("keeps groups and treats slashes in stored tag names literally", async () => {
    const db = await getDb();
    db.insert(tags)
      .values([
        { id: "d", name: "One/Alpha" },
        { id: "e", name: "One/Alpha/Detail" },
      ])
      .run();
    db.insert(tagGroupMembers)
      .values({ tagId: "d", groupId: "y", sortOrder: 10 })
      .run();
    db.insert(saves)
      .values({
        id: "s3",
        source: "web",
        sourceId: "s3",
        url: "https://example.com/nested",
        tags: ["Alpha", "One/Alpha", "One/Alpha/Detail"],
      })
      .run();
    const before = await snapshot();
    const groups = await listGroups();
    await tagsQueries["tags.delete"]({ name: ["Alpha", "Beta"] });
    expect(await listGroups()).toMatchObject([
      { name: "One", tagNames: [] },
      { name: "Two", tagNames: ["Keep", "One/Alpha"] },
    ]);
    expect((await snapshot()).items[2]?.tags).toEqual([
      "One/Alpha",
      "One/Alpha/Detail",
    ]);
    expect(await undo()).toBe(true);
    expect(await listGroups()).toEqual(groups);
    expect(await snapshot()).toEqual(before);

    await tagsQueries["tags.merge"]({
      from: ["Alpha", "Beta"],
      to: "One/Alpha",
    });
    expect(await listGroups()).toMatchObject([
      { name: "One", tagNames: ["One/Alpha"] },
      { name: "Two", tagNames: ["Keep", "One/Alpha"] },
    ]);
    expect((await snapshot()).items[2]?.tags).toEqual([
      "One/Alpha",
      "One/Alpha/Detail",
    ]);
    expect(await undo()).toBe(true);
    expect(await snapshot()).toEqual(before);
  });

  it("removes unused tags and leaves a retry out of the Undo history", async () => {
    const db = await getDb();
    db.insert(tags)
      .values([
        { id: "d", name: "Unused" },
        { id: "e", name: "Old" },
      ])
      .run();
    const before = await snapshot();
    const name = ["Old", "Unused"];
    expect(await tagSaveIds(name)).toEqual([]);
    expect(await tagsQueries["tags.delete"]({ name })).toEqual({
      ok: true,
      affected: 2,
    });
    expect(await tagsQueries["tags.delete"]({ name })).toEqual({
      ok: true,
      affected: 0,
    });
    expect(await undo()).toBe(true);
    expect(canUndo()).toBe(false);
    expect(await snapshot()).toEqual(before);
  });

  it("does not offer a partial Undo for tag conversion", async () => {
    expect(await tagsQueries["tags.convertToGroup"]({ name: "Alpha" })).toEqual(
      { ok: true },
    );
    expect(canUndo()).toBe(false);
  });
});
