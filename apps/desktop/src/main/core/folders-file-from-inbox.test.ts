import type { Save } from "@pond/schema/db";
import type { Transaction } from "@pond/schema/tx";
import { expect, it } from "vitest";
import { fileSavesFromInbox } from "./folders";
import type { FileFromInboxRuntime } from "./folders";

type InboxRow = Pick<Save, "id" | "inboxState" | "inboxUntil" | "deletedAt">;

function fixture(
  rows: Array<InboxRow>,
  memberships: Record<string, Array<string>>,
) {
  const planned: Array<Array<{ saveId: string; folderIds: Array<string> }>> =
    [];
  const executed: Array<Array<Transaction>> = [];
  const recorded: Array<Array<Transaction>> = [];
  const runtime: FileFromInboxRuntime = {
    run: (operation) => operation(),
    folderIdsForSave: async (saveId) => memberships[saveId] ?? [],
    inboxRows: async (saveIds) =>
      rows.filter((row) => saveIds.includes(row.id)),
    planAssignments: async (assignments) => {
      planned.push(assignments);
      return assignments.map((assignment): Transaction => ({
        kind: "update",
        model: "save_folder",
        id: assignment.saveId,
        patch: { folderIds: assignment.folderIds },
        before: { folderIds: memberships[assignment.saveId] ?? [] },
      }));
    },
    execute: async (transactions) => {
      executed.push(transactions);
      return [];
    },
    recordUndo: (transactions) => {
      recorded.push(transactions);
      return "undo-1";
    },
  };
  return { planned, executed, recorded, runtime };
}

it("files a Save under review into several folders and marks it processed as one Undo step", async () => {
  const { planned, executed, recorded, runtime } = fixture(
    [{ id: "save-a", inboxState: "review", inboxUntil: null, deletedAt: null }],
    { "save-a": ["folder-old"] },
  );

  const result = await fileSavesFromInbox(
    { saveIds: ["save-a"], folderIds: ["folder-a", "folder-b"] },
    runtime,
  );

  expect(result).toEqual({ ok: true, undoId: "undo-1" });
  expect(planned).toEqual([
    [
      {
        saveId: "save-a",
        folderIds: ["folder-old", "folder-a", "folder-b"],
      },
    ],
  ]);
  expect(executed).toEqual([
    [
      expect.objectContaining({ model: "save_folder", id: "save-a" }),
      expect.objectContaining({
        kind: "update",
        model: "save",
        id: "save-a",
        before: { inboxState: "review", inboxUntil: null },
        patch: { inboxState: "processed", inboxUntil: null },
      }),
    ],
  ]);
  expect(recorded).toEqual(executed);
});

it("files a Save that is no longer waiting without changing its Inbox state", async () => {
  const { executed, runtime } = fixture(
    [
      {
        id: "save-a",
        inboxState: "processed",
        inboxUntil: null,
        deletedAt: null,
      },
    ],
    {},
  );

  await fileSavesFromInbox(
    { saveIds: ["save-a"], folderIds: ["folder-a"] },
    runtime,
  );

  expect(executed).toEqual([
    [expect.objectContaining({ model: "save_folder", id: "save-a" })],
  ]);
});
