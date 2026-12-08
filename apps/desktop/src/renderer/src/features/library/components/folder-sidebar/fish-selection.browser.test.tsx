import type { FishPlacement, FishSummary } from "@shared/fish-contracts";
import { act } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { createFolderSidebarHarness } from "./test-harness";

function fishFixture(id: string, name: string): FishSummary {
  return {
    id,
    name,
    color: "orange",
    species: "koi",
    instructions: "",
    scope: { folderIds: [], tags: [] },
    model: null,
    routines: [],
    lastRun: null,
    createdAt: 0,
    updatedAt: 0,
    activity: null,
    latest: null,
  };
}

const school = [
  fishFixture("default", "Koi"),
  fishFixture("a", "Alpha"),
  fishFixture("b", "Bravo"),
  fishFixture("c", "Charlie"),
  fishFixture("d", "Delta"),
];

async function click(
  target: Element,
  keys: { shift?: boolean; toggle?: boolean } = {},
) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
        shiftKey: keys.shift ?? false,
        metaKey: keys.toggle ?? false,
        ctrlKey: keys.toggle ?? false,
      }),
    );
  });
}

async function rightClick(target: Element) {
  await act(async () => {
    target.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        button: 2,
        clientX: 24,
        clientY: 200,
      }),
    );
  });
}

function menuLabels(): Array<string> {
  return [...document.querySelectorAll('[role="menuitem"]')].map(
    (item) => item.textContent?.trim() ?? "",
  );
}

describe("Fish multi-select", () => {
  const harness = createFolderSidebarHarness();
  const arrange =
    vi.fn<(input: { placements: Array<FishPlacement> }) => void>();
  const remove = vi.fn<(input: { id: string }) => void>();
  let arranged = Promise.withResolvers<void>();
  let removedTwo = Promise.withResolvers<void>();

  beforeEach(async () => {
    arranged = Promise.withResolvers<void>();
    removedTwo = Promise.withResolvers<void>();
    await harness.setup();
    arrange.mockReset();
    remove.mockReset();
    harness.set({ fish: school });
    bridge.use({
      query: {
        "fish.arrange": (input) => {
          arrange(input);
          arranged.resolve();
          return { ok: true };
        },
        "fish.delete": (input) => {
          remove(input);
          if (remove.mock.calls.length === 2) removedTwo.resolve();
          return { ok: true };
        },
      },
    });
  });
  afterEach(() => harness.cleanup());

  async function mountFish() {
    const router = await harness.mount("/fish/a");
    await vi.waitFor(() => harness.button("Alpha"));
    return router;
  }

  function selected(): Array<string> {
    return [...harness.host.querySelectorAll("[data-selected]")].map(
      (node) => node.getAttribute("aria-label") ?? "",
    );
  }

  it("selects a range with Shift and toggles with the modifier without opening", async () => {
    const router = await mountFish();
    await click(harness.button("Alpha"));
    await click(harness.button("Charlie"), { shift: true });
    expect(selected()).toEqual(["Alpha", "Bravo", "Charlie"]);
    expect(router.state.location.pathname).toBe("/fish/a");
    expect(harness.host.textContent).toContain("3 selected");

    await click(harness.button("Bravo"), { toggle: true });
    expect(selected()).toEqual(["Alpha", "Charlie"]);

    await click(harness.button("Delta"), { toggle: true });
    expect(selected()).toEqual(["Alpha", "Charlie", "Delta"]);
    expect(router.state.location.pathname).toBe("/fish/a");
  });

  it("clears on a plain click, Escape and empty space", async () => {
    const router = await mountFish();
    await click(harness.button("Bravo"), { shift: true });
    expect(selected()).toEqual(["Alpha", "Bravo"]);

    await act(async () =>
      document.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      ),
    );
    expect(selected()).toEqual([]);

    await click(harness.button("Charlie"), { shift: true });
    expect(selected()).toEqual(["Alpha", "Bravo", "Charlie"]);
    const group = harness.host.querySelector('div[aria-label="Fish"]');
    if (!group) throw new Error("Missing Fish group");
    await click(group);
    expect(selected()).toEqual([]);

    await click(harness.button("Bravo"), { shift: true });
    await click(harness.button("Delta"));
    expect(selected()).toEqual([]);
    expect(router.state.location.pathname).toBe("/fish/d");
  });

  it("acts on the whole selection from the context menu", async () => {
    await mountFish();
    await click(harness.button("Charlie"), { shift: true });
    await rightClick(harness.button("Bravo"));
    await vi.waitFor(() => expect(menuLabels()).toContain("Pin 3 Fish"));
    expect(menuLabels()).toEqual(
      expect.arrayContaining(["Move 3 Fish To", "Delete 3 Fish"]),
    );
    expect(menuLabels()).not.toContain("Edit Fish");
    expect(menuLabels()).not.toContain("Open Chat");

    await act(async () => harness.menuItem("Pin 3 Fish").click());
    await arranged.promise;
    expect(arrange).toHaveBeenCalledTimes(1);
    const placements = arrange.mock.calls[0]?.[0].placements ?? [];
    expect(
      placements.filter((entry) => entry.pinned).map((entry) => entry.id),
    ).toEqual(["a", "b", "c"]);
  });

  it("keeps the single-fish menu for a row outside the selection", async () => {
    await mountFish();
    await click(harness.button("Bravo"), { shift: true });
    await rightClick(harness.button("Delta"));
    await vi.waitFor(() => expect(menuLabels()).toContain("Open Chat"));
    expect(menuLabels()).not.toContain("Delete 2 Fish");
  });

  it("confirms once before deleting every selected fish", async () => {
    await mountFish();
    await click(harness.button("Koi"), { toggle: true });
    expect(selected()).toEqual(["Koi", "Alpha"]);
    await click(harness.button("Bravo"), { toggle: true });
    await rightClick(harness.button("Alpha"));
    /** The default fish can't be deleted, so the count leaves it out. */
    await vi.waitFor(() => expect(menuLabels()).toContain("Delete 2 Fish"));
    await act(async () => harness.menuItem("Delete 2 Fish").click());

    const dialog = await vi.waitFor(() => {
      const node = [
        ...document.querySelectorAll('[role="alertdialog"], [role="dialog"]'),
      ].find((entry) => entry.textContent?.includes("their conversations"));
      if (!node) throw new Error("Missing confirm");
      return node;
    });
    expect(dialog.textContent).toContain("Delete 2 Fish");
    const confirm = [...dialog.querySelectorAll("button")].find(
      (button) => button.textContent?.trim() === "Delete",
    );
    if (!confirm) throw new Error("Missing Delete");
    await act(async () => confirm.click());
    await act(async () => removedTwo.promise);
    expect(remove.mock.calls.map(([input]) => input.id)).toEqual(["a", "b"]);
  });
});
