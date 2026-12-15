import type { BulkQueryResults } from "@shared/bulk-contracts";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { pool } from "../state/pool";
import { selection } from "../state/selection";
import { normalise, SavePatchSchema } from "./reconcile";
import { moveSelectionToTrash } from "./triage";

type BulkEditResult = BulkQueryResults["saves.bulkEdit"];

let pending: PromiseWithResolvers<BulkEditResult>;

beforeEach(() => {
  pool.clear();
  for (const id of ["a", "b", "c"]) {
    const save = normalise(SavePatchSchema.parse(wireSave({ id, title: id })));
    if (!save) throw new Error("Invalid fixture");
    pool.upsert(save);
  }
  pending = Promise.withResolvers();
  bridge.use({
    query: {
      "saves.bulkEdit": () => pending.promise,
      "feedback.emit": () => ({ ok: true }),
    },
  });
});

afterEach(() => {
  pool.clear();
  selection.clear();
});

it("moves Saves to Trash in the same turn, with motion on", async () => {
  const move = moveSelectionToTrash(["a", "b"]);
  expect(window.pond.query).toHaveBeenCalledWith("saves.bulkEdit", {
    ids: ["a", "b"],
    operation: { kind: "trash" },
  });
  expect(pool.get("a")?.deletedAt).not.toBeNull();
  expect(pool.get("b")?.deletedAt).not.toBeNull();
  pending.resolve({ changed: 2, undoId: null });
  await move;
});

it("deselects only the trashed Saves and keeps the cursor for an open preview", async () => {
  selection.set(["a", "b"]);
  selection.setCursor("a");
  const move = moveSelectionToTrash(["a", "b"]);
  selection.add("c");
  pending.resolve({ changed: 2, undoId: null });
  await move;
  expect(selection.snapshot()).toEqual(["c"]);
  expect(selection.getCursor()).toBe("a");
});

it("brings the Saves back, still selected, when the move fails", async () => {
  selection.set(["a", "b"]);
  const move = moveSelectionToTrash(["a", "b"]);
  pending.reject(new Error("Disk unavailable"));
  await move;
  expect(pool.get("a")?.deletedAt).toBeNull();
  expect(pool.get("b")?.deletedAt).toBeNull();
  expect(selection.snapshot()).toEqual(["a", "b"]);
});
