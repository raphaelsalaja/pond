import { afterEach, describe, expect, it, vi } from "vitest";
import {
  beginLibraryLayoutTransition,
  completeLibraryLayoutTransition,
  playLibraryArrivals,
  springEasing,
  takeLibraryArrivals,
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

  it("settles only Saves that just arrived, top to bottom, staggered", () => {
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

    const landing = takeLibraryArrivals(grid, (id) => arrived.delete(id));
    playLibraryArrivals(landing);

    expect(landing.map(({ card: node }) => node.dataset.saveId)).toEqual([
      "first",
      "second",
    ]);
    expect(oldAnimate).not.toHaveBeenCalled();
    expect(firstAnimate).toHaveBeenCalledWith(
      [
        { scale: "0.92", translate: "0px 10px", transformOrigin: "center" },
        { scale: "1", translate: "0px 0px", transformOrigin: "center" },
      ],
      expect.objectContaining({ delay: 0, fill: "backwards" }),
    );
    expect(secondAnimate).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ delay: 60 }),
    );
  });

  it("ripples the cards an arrival pushes aside out from where it lands", () => {
    const root = document.createElement("div");
    root.dataset.slot = "window";
    const viewport = document.createElement("main");
    viewport.dataset.libraryGridViewport = "";
    viewport.style.position = "fixed";
    place(viewport, 0, 0, 800, 800);
    const grid = document.createElement("ul");
    const near = card("near");
    const far = card("far");
    const arrival = card("arrival");
    place(near, 0, 0, 100, 100);
    place(far, 300, 0, 100, 100);
    grid.append(near, far);
    viewport.append(grid);
    root.append(viewport);
    document.body.append(root);
    const nearAnimate = vi.spyOn(near, "animate");
    const farAnimate = vi.spyOn(far, "animate");

    beginLibraryLayoutTransition("arrival");
    place(arrival, 0, 0, 100, 100);
    grid.append(arrival);
    place(near, 120, 0, 100, 100);
    place(far, 420, 0, 100, 100);
    const landing = takeLibraryArrivals(grid, (id) => id === "arrival");
    completeLibraryLayoutTransition(grid, landing);

    const nearDelay = nearAnimate.mock.calls[0]?.[1];
    const farDelay = farAnimate.mock.calls[0]?.[1];
    expect(nearDelay).toEqual(expect.objectContaining({ delay: 14 }));
    expect(farDelay).toEqual(expect.objectContaining({ delay: 50 }));
  });

  it("lets arrivals appear in place under reduced motion", () => {
    document.documentElement.dataset.reduceMotion = "true";
    const grid = document.createElement("ul");
    const node = card("new");
    place(node, 0, 0, 100, 100);
    grid.append(node);
    document.body.append(grid);
    const animate = vi.spyOn(node, "animate");

    playLibraryArrivals(takeLibraryArrivals(grid, (id) => id === "new"));
    delete document.documentElement.dataset.reduceMotion;

    expect(animate).not.toHaveBeenCalled();
  });

  it("samples a spring that overshoots a little and ends at rest", () => {
    const stops = springEasing(0.72)
      .slice("linear(".length, -1)
      .split(", ")
      .map(Number);
    expect(stops[0]).toBe(0);
    expect(stops.at(-1)).toBe(1);
    expect(Math.max(...stops)).toBeGreaterThan(1);
    expect(Math.max(...stops)).toBeLessThan(1.05);
  });
});
