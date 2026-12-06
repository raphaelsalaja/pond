import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVAL_ENTER_ID,
  ARRIVAL_GLIDE_ID,
  arrivalDelays,
  playSaveArrivals,
} from "./save-arrival-motion";
import type { ArrivalGeometry } from "./save-arrival-motion";

function card(id: string): HTMLLIElement {
  const node = document.createElement("li");
  node.dataset.libraryCard = "";
  node.dataset.saveId = id;
  return node;
}

function slot(top: number, left = 0): ArrivalGeometry {
  return { top, left, width: 100, height: 100 };
}

function mount(ids: ReadonlyArray<string>) {
  const viewport = document.createElement("main");
  viewport.dataset.libraryGridViewport = "";
  viewport.style.cssText =
    "position:fixed;top:0;left:0;width:500px;height:500px;overflow:auto";
  const grid = document.createElement("ul");
  grid.style.cssText = "position:relative;height:2000px;margin:0;padding:0";
  const cards = new Map(ids.map((id) => [id, card(id)]));
  grid.append(...cards.values());
  viewport.append(grid);
  document.body.append(viewport);
  return { grid, cards };
}

describe("save arrival motion", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("fades the new Save in and glides the cards it pushes aside", () => {
    const { grid, cards } = mount(["new", "moved", "still", "below"]);
    const previous = new Map([
      ["moved", slot(0)],
      ["still", slot(0, 200)],
      ["below", slot(900)],
    ]);
    const current = new Map([
      ["new", slot(0)],
      ["moved", slot(120)],
      ["still", slot(0, 200)],
      ["below", slot(1020)],
    ]);
    const spies = new Map(
      [...cards].map(([id, node]) => [id, vi.spyOn(node, "animate")]),
    );

    playSaveArrivals(grid, previous, current, new Set(["new"]));

    expect(spies.get("new")).toHaveBeenCalledWith(
      [
        { opacity: 0, scale: "0.97" },
        { opacity: 1, scale: "1" },
      ],
      expect.objectContaining({ id: ARRIVAL_ENTER_ID, fill: "backwards" }),
    );
    expect(spies.get("moved")).toHaveBeenCalledWith(
      [
        expect.objectContaining({ translate: "0px -120px" }),
        expect.objectContaining({ translate: "0px 0px" }),
      ],
      expect.objectContaining({ id: ARRIVAL_GLIDE_ID, composite: "add" }),
    );
    expect(spies.get("still")).not.toHaveBeenCalled();
    expect(spies.get("below")).not.toHaveBeenCalled();
  });

  it("lands every card in place under reduced motion", () => {
    document.documentElement.dataset.reduceMotion = "true";
    try {
      const { grid, cards } = mount(["new", "moved"]);
      const spy = vi.spyOn(cards.get("moved")!, "animate");
      const enter = vi.spyOn(cards.get("new")!, "animate");
      playSaveArrivals(
        grid,
        new Map([["moved", slot(0)]]),
        new Map([
          ["new", slot(0)],
          ["moved", slot(120)],
        ]),
        new Set(["new"]),
      );
      expect(spy).not.toHaveBeenCalled();
      expect(enter).not.toHaveBeenCalled();
    } finally {
      delete document.documentElement.dataset.reduceMotion;
    }
  });

  it("staggers a small batch in reading order and lands a large one together", () => {
    const small = arrivalDelays([
      { id: "b", ...slot(0, 200) },
      { id: "a", ...slot(0, 0) },
      { id: "c", ...slot(120, 0) },
    ]);
    expect([...small]).toEqual([
      ["a", 0],
      ["b", 30],
      ["c", 60],
    ]);
    const large = arrivalDelays(
      Array.from({ length: 30 }, (_, index) => ({
        id: `s${index}`,
        ...slot(index * 120),
      })),
    );
    expect(new Set(large.values())).toEqual(new Set([0]));
  });
});
