import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginLibraryLayoutTransition,
  completeLibraryLayoutTransition,
  playLibraryArrivals,
} from "./library-layout-transition";

function place(
  node: HTMLElement,
  left: number,
  top: number,
  width: number,
  height: number,
): void {
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
  node.style.width = `${width}px`;
  node.style.height = `${height}px`;
}

function card(id: string): HTMLLIElement {
  const node = document.createElement("li");
  node.dataset.libraryCard = "";
  node.dataset.saveId = id;
  node.style.position = "absolute";
  return node;
}

describe("library layout transition", () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it("FLIPs only mounted cards that intersected the viewport", () => {
    const root = document.createElement("div");
    root.dataset.slot = "window";
    const viewport = document.createElement("main");
    viewport.dataset.libraryGridViewport = "";
    viewport.style.position = "fixed";
    place(viewport, 0, 0, 500, 500);
    const grid = document.createElement("ul");
    const visible = card("visible");
    const offscreen = card("offscreen");
    place(visible, 20, 30, 100, 120);
    place(offscreen, 20, 700, 100, 120);
    grid.append(visible, offscreen);
    viewport.append(grid);
    root.append(viewport);
    document.body.append(root);
    const visibleAnimate = vi.spyOn(visible, "animate");
    const offscreenAnimate = vi.spyOn(offscreen, "animate");

    beginLibraryLayoutTransition();
    expect(root.hasAttribute("data-layout-transition")).toBe(true);
    place(visible, 70, 80, 200, 240);
    completeLibraryLayoutTransition(grid);

    expect(root.hasAttribute("data-layout-transition")).toBe(false);
    expect(visibleAnimate).toHaveBeenCalledTimes(1);
    expect(offscreenAnimate).not.toHaveBeenCalled();
    expect(visibleAnimate).toHaveBeenCalledWith(
      [
        {
          scale: "0.5 0.5",
          transformOrigin: "top left",
          translate: "-50px -50px",
        },
        {
          scale: "1 1",
          transformOrigin: "top left",
          translate: "0px 0px",
        },
      ],
      expect.objectContaining({ composite: "add", duration: 200 }),
    );
  });

  it("fades in only Saves that just arrived, top to bottom, staggered", () => {
    const grid = document.createElement("ul");
    const old = card("old");
    const second = card("second");
    const first = card("first");
    place(old, 0, 0, 100, 100);
    place(second, 120, 140, 100, 100);
    place(first, 0, 140, 100, 100);
    grid.append(old, second, first);
    document.body.append(grid);
    const arrived = new Set(["first", "second"]);
    const firstAnimate = vi.spyOn(first, "animate");
    const secondAnimate = vi.spyOn(second, "animate");
    const oldAnimate = vi.spyOn(old, "animate");

    playLibraryArrivals(grid, (id) => arrived.delete(id));

    expect(oldAnimate).not.toHaveBeenCalled();
    expect(firstAnimate).toHaveBeenCalledWith(
      [
        { opacity: 0, scale: "0.96", transformOrigin: "center" },
        { opacity: 1, scale: "1", transformOrigin: "center" },
      ],
      expect.objectContaining({ delay: 0, duration: 220, fill: "backwards" }),
    );
    expect(secondAnimate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ delay: 30 }),
    );
  });

  it("lets arrivals appear in place under reduced motion", () => {
    document.documentElement.dataset.reduceMotion = "true";
    const grid = document.createElement("ul");
    const node = card("new");
    place(node, 0, 0, 100, 100);
    grid.append(node);
    document.body.append(grid);
    const animate = vi.spyOn(node, "animate");
    const taken: Array<string> = [];

    playLibraryArrivals(grid, (id) => taken.push(id) > 0);
    delete document.documentElement.dataset.reduceMotion;

    expect(taken).toEqual(["new"]);
    expect(animate).not.toHaveBeenCalled();
  });
});
