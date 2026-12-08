import { afterEach, expect, it, vi } from "vitest";
import { selection } from "@/features/saves/state/selection";
import { tagClipboard } from "@/features/tags";
import { bridge } from "@/shared/test/pond-bridge";
import { wireSave } from "@/shared/test/wire-save";
import { pool } from "../state/pool";
import { normalise, SavePatchSchema } from "./reconcile";
import {
  addTagsToSelection,
  copyTagsForSelection,
  copyUrlsForSelection,
  pasteTagsForSelection,
  retryFailedSelection,
  trashSelection,
} from "./selection";

const ids = Array.from({ length: 301 }, (_, index) => `save-${index}`);
function seed() {
  const save = normalise(
    SavePatchSchema.parse({ id: ids[0], url: "https://example.com/0" }),
  );
  if (!save) throw new Error("Invalid fixture");
  pool.upsert(save);
}
afterEach(() => {
  pool.clear();
  selection.clear();
  tagClipboard.clear();
});
function hasTitle(detail: unknown): detail is { title: string } {
  return (
    typeof detail === "object" &&
    detail !== null &&
    "title" in detail &&
    typeof detail.title === "string"
  );
}
function notificationTitle(event: Event): string | undefined {
  if (!("detail" in event)) {
    return undefined;
  }
  return hasTitle(event.detail) ? event.detail.title : undefined;
}
it("adds tags and retries using all selected IDs without hydrating the renderer pool", async () => {
  seed();
  bridge.use({
    query: {
      "saves.bulkEdit": () => ({ changed: 301, undoId: null }),
      "saves.retryFailed": () => ({ ok: true, requeued: 301 }),
    },
  });
  await addTagsToSelection(ids, ["Reviewed"]);
  await retryFailedSelection(ids);
  expect(vi.mocked(window.pond.query).mock.calls).toEqual([
    [
      "saves.bulkEdit",
      { ids, operation: { kind: "tags", tags: ["Reviewed"] } },
    ],
    ["saves.retryFailed", { ids }],
  ]);
  expect(pool.snapshot()).toHaveLength(1);
});
it("confirms a tag copy but lets the pasted tags speak for themselves", async () => {
  const save = normalise(
    SavePatchSchema.parse({
      id: "tagged",
      url: "https://example.com/tagged",
      tags: ["Reviewed"],
    }),
  );
  if (!save) throw new Error("Invalid fixture");
  pool.upsert(save);
  const titles: Array<string | undefined> = [];
  const listener = (event: Event) => titles.push(notificationTitle(event));
  window.addEventListener("pond:notification", listener);
  bridge.use({
    query: { "saves.bulkEdit": () => ({ changed: 301, undoId: null }) },
  });

  try {
    await copyTagsForSelection(["tagged"]);
    expect(titles).toEqual(["Tags copied"]);

    await pasteTagsForSelection(ids);
    expect(window.pond.query).toHaveBeenCalledWith("saves.bulkEdit", {
      ids,
      operation: { kind: "tags", tags: ["Reviewed"] },
    });
    expect(titles).toEqual(["Tags copied"]);
  } finally {
    window.removeEventListener("pond:notification", listener);
  }
});
it("hydrates cold metadata before copying every selected URL", async () => {
  seed();
  let copied = "";
  const requested: Array<Array<string>> = [];
  bridge.use({
    query: {
      "saves.getMany": (input) => {
        requested.push(input.ids);
        return input.ids.map((id) =>
          wireSave({ id, url: `https://example.com/${id.slice(5)}` }),
        );
      },
      "clipboard.writeText": ({ text }) => {
        copied = text;
        return { ok: true };
      },
    },
  });
  expect((await copyUrlsForSelection(ids)).ok).toBe(true);
  expect(requested.flat()).toEqual(ids.slice(1));
  expect(copied.split("\n")).toHaveLength(301);
  expect(copied.split("\n").at(-1)).toBe("https://example.com/300");
});
it("copies only source URLs, never a local Save's pond: placeholder", async () => {
  const saves = [
    wireSave({ id: "web", url: "https://example.com/web" }),
    wireSave({ id: "local" }),
  ];
  let copied: string | null = null;
  bridge.use({
    query: {
      "saves.getMany": () => saves,
      "clipboard.writeText": ({ text }) => {
        copied = text;
        return { ok: true };
      },
    },
  });
  expect((await copyUrlsForSelection(["web", "local"])).ok).toBe(true);
  expect(copied).toBe("https://example.com/web");

  copied = null;
  expect(await copyUrlsForSelection(["local"])).toEqual({
    ok: false,
    message: "No links in selection",
  });
  expect(copied).toBeNull();
});
it("keeps the full selection available when a bulk mutation fails", async () => {
  seed();
  selection.set(ids);
  bridge.use({
    query: {
      "saves.bulkEdit": async () => {
        throw new Error("Disk unavailable");
      },
    },
  });
  await expect(trashSelection(ids)).rejects.toThrow("Disk unavailable");
  expect(selection.snapshot()).toEqual(ids);
  expect(pool.get("save-0")?.deletedAt).toBeNull();
});
