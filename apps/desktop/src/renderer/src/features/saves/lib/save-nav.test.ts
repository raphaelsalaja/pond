import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentLocation, openLibraryAt } from "@/app/test/library-router";
import { normalise, SavePatchSchema } from "@/features/saves/lib/reconcile";
import { noteDock } from "@/features/saves/state/note-dock";
import { pool } from "@/features/saves/state/pool";
import { resultNavigation } from "@/features/saves/state/result-navigation";
import { saveSplit } from "@/features/saves/state/save-split";
import { primarySelection, selection } from "@/features/saves/state/selection";
import { openSave, stepSave } from "./save-nav";

describe("opening Saves beside a docked Note", () => {
  beforeEach(() => {
    for (const id of ["a", "note", "b"]) {
      const save = normalise(
        SavePatchSchema.parse({ id, url: `https://example.com/${id}` }),
      );
      if (!save) throw new Error("Invalid Save fixture");
      pool.upsert(save);
    }
    selection.clear();
    primarySelection.set(null);
    resultNavigation.setSource({ key: "results", ids: ["a", "note", "b"] });
  });

  afterEach(() => {
    noteDock.undock();
    saveSplit.setActive(false);
    pool.clear();
    resultNavigation.setSource({ key: "empty", ids: [] });
    selection.clear();
    primarySelection.set(null);
  });

  it("focuses the pane instead of opening the docked Note in the viewer", async () => {
    const router = await openLibraryAt("/?save=a");
    const focus = vi.fn();
    noteDock.dock("note");
    const stop = noteDock.onFocus("note", focus);
    try {
      openSave("note");
      expect(focus).toHaveBeenCalledOnce();
      expect(currentLocation(router).search.save).toBe("a");
    } finally {
      stop();
    }
  });

  it.each([
    { from: "a", delta: 1, to: "b" },
    { from: "b", delta: -1, to: "a" },
  ])(
    "steps from $from past the docked Note to $to",
    async ({ from, delta, to }) => {
      const router = await openLibraryAt(`/?save=${from}`);
      noteDock.dock("note");
      selection.setCursor(from);
      stepSave(from, delta);
      await vi.waitFor(() =>
        expect(currentLocation(router).search.save).toBe(to),
      );
    },
  );

  it("steps onto a Note that is not docked", async () => {
    const router = await openLibraryAt("/?save=a");
    selection.setCursor("a");
    stepSave("a", 1);
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBe("note"),
    );
  });

  it("opens the docked Note in the viewer while the split hides its pane", async () => {
    const router = await openLibraryAt("/?save=a");
    const focus = vi.fn();
    noteDock.dock("note");
    saveSplit.setActive(true);
    const stop = noteDock.onFocus("note", focus);
    try {
      openSave("note");
      expect(focus).not.toHaveBeenCalled();
      await vi.waitFor(() =>
        expect(currentLocation(router).search.save).toBe("note"),
      );
    } finally {
      stop();
    }
  });

  it("steps onto the docked Note while the split hides its pane", async () => {
    const router = await openLibraryAt("/?save=a");
    noteDock.dock("note");
    saveSplit.setActive(true);
    selection.setCursor("a");
    stepSave("a", 1);
    await vi.waitFor(() =>
      expect(currentLocation(router).search.save).toBe("note"),
    );
  });
});
