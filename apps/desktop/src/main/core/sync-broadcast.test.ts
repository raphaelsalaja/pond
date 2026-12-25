import type { SyncAction } from "@pond/schema/db";
import { expect, it } from "vitest";
import { toWireSyncAction } from "../ipc/wire";
import { broadcastSyncAction, registerSyncActionListener } from "./executor";

const createdAt = new Date("2026-01-02T03:04:05Z");

const edit: SyncAction = {
  id: 1,
  batchId: "batch-1",
  modelName: "save",
  modelId: "save-1",
  action: "U",
  data: { title: "New", rawJson: { kept: true }, editedAt: createdAt },
  prevData: { title: "Old", rawJson: { kept: false } },
  actor: "user",
  actorReason: null,
  createdAt,
};

it("sends windows the new values without the old row", () => {
  expect(toWireSyncAction(edit)).toStrictEqual({
    id: 1,
    batchId: "batch-1",
    modelName: "save",
    modelId: "save-1",
    action: "U",
    data: {
      title: "New",
      rawJson: { kept: true },
      editedAt: createdAt.getTime(),
    },
    actor: "user",
    actorReason: null,
    createdAt: createdAt.getTime(),
  });
});

it("still gives main-process listeners the old row", () => {
  const heard: Array<SyncAction> = [];
  const stop = registerSyncActionListener((action) => heard.push(action));
  broadcastSyncAction(edit);
  stop();
  expect(heard).toStrictEqual([edit]);
});
