import { expect, it } from "vitest";
import { isBackgroundWrite } from "./background-fields";
import type { WireSyncAction } from "./wire";

function update(
  data: WireSyncAction["data"],
  patch: Partial<WireSyncAction> = {},
): WireSyncAction {
  return {
    id: 1,
    batchId: null,
    modelName: "save",
    modelId: "save",
    action: "U",
    data,
    actor: "system",
    actorReason: null,
    createdAt: 0,
    ...patch,
  };
}
const list = { searching: false };
const search = { searching: true };

it("skips a patch of model results no list reads", () => {
  const embedded = update({ embedding: [1], embeddingModel: "model" });
  expect(isBackgroundWrite(embedded, list)).toBe(true);
  expect(isBackgroundWrite(embedded, search)).toBe(true);
});

it("refreshes a search or filter when the words it reads change", () => {
  const captioned = update({ caption: "A pond", captionModel: "model" });
  expect(isBackgroundWrite(captioned, list)).toBe(true);
  expect(isBackgroundWrite(captioned, search)).toBe(false);
});

it("refreshes for any field it doesn't know, even beside ones it does", () => {
  expect(isBackgroundWrite(update({ phash: "0", title: "New" }), list)).toBe(
    false,
  );
  expect(isBackgroundWrite(update({ somethingNew: 1 }), list)).toBe(false);
});

it("refreshes when the action isn't a plain Save update", () => {
  const data = { phash: "0" };
  for (const action of [
    update(null),
    update({}),
    update([data]),
    update(data, { action: "I" }),
    update(data, { action: "D" }),
    update(data, { action: "A" }),
    update(data, { modelName: "folder" }),
  ]) {
    expect(isBackgroundWrite(action, list)).toBe(false);
  }
});
