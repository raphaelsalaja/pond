import { afterEach, describe, expect, it, vi } from "vitest";
import {
  itemIntersectsViewport,
  markLibraryLayoutTransition,
  mountedLibraryArrivals,
  playLibraryArrivals,
  playLibraryLayoutTransition,
  scrollAnchorShift,
  springEasing,
} from "./library-layout-transition";
import type { LayoutGeometry } from "./library-layout-transition";

function item(
  id: string,
  left: number,
  top: number,
  width = 100,
  height = 120,
): LayoutGeometry {
  return { id, left, top, width, height };
}

function byId(items: ReadonlyArray<LayoutGeometry>) {
  return new Map(items.map((entry) => [entry.id, entry]));
}

function card(id: string): HTMLLIElement {
  const node = document.createElement("li");
  node.dataset.libraryCard = "";
  node.dataset.saveId = id;
  node.style.position = "absolute";
  return node;
}

function place(node: HTMLElement, geometry: LayoutGeometry): void {
  node.style.width = `${geometry.width}px`;
  node.style.height = `${geometry.height}px`;
  node.style.transform = `translate(${geometry.left}px, ${geometry.top}px)`;
}

describe("library layout transition", () => {
  afterEach(() => {
    document.body.replaceChildren();
    delete document.documentElement.dataset.reduceMotion;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it("animates visible cards from their previous committed geometry, without a pre-mutation snapshot", () => {
    const grid = document.createElement("ul");
    const visible = card("visible");
    const offscreen = card("offscreen");
    const visibleAfter = item("visible", 70, 80, 200, 240);
    const offscreenAfter = item("offscreen", 20, 700);
    place(visible, visibleAfter);
    place(offscreen, offscreenAfter);
    grid.append(visible, offscreen);
    document.body.append(grid);
    const visibleAnimate = vi.spyOn(visible, "animate");
    const offscreenAnimate = vi.spyOn(offscreen, "animate");

    playLibraryLayoutTransition(grid, {
      before: byId([item("visible", 20, 30), item("offscreen", 20, 620)]),
      after: byId([visibleAfter, offscreenAfter]),
      viewportTop: 0,
      viewportBottom: 500,
    });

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

  it("settles only mounted Saves that just arrived, top to bottom, staggered", () => {
    const grid = document.createElement("ul");
    const old = card("old");
    const second = card("second");
    const first = card("first");
    grid.append(old, second, first);
    document.body.append(grid);
    const firstItem = item("first", 0, 140);
    const secondItem = item("second", 120, 140);
    const firstAnimate = vi.spyOn(first, "animate");
    const secondAnimate = vi.spyOn(second, "animate");
    const oldAnimate = vi.spyOn(old, "animate");

    const landing = mountedLibraryArrivals(
      grid,
      ["second", "first"],
      byId([firstItem, secondItem]),
    );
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

  it("uses a quieter compositor-only reveal for bulk arrivals", () => {
    const grid = document.createElement("ul");
    const node = card("new");
    grid.append(node);
    document.body.append(grid);
    const animate = vi.spyOn(node, "animate");

    playLibraryArrivals(
      mountedLibraryArrivals(grid, ["new"], byId([item("new", 0, 0)])),
      { subdued: true },
    );

    expect(animate).toHaveBeenCalledTimes(1);
    const [frames, options] = animate.mock.calls[0] ?? [];
    expect(JSON.stringify(frames)).not.toContain("blur");
    expect(options).toEqual(expect.objectContaining({ duration: 240 }));
  });

  it("ripples the cards an arrival pushes aside out from where it lands", () => {
    const grid = document.createElement("ul");
    const near = card("near");
    const far = card("far");
    const arrival = card("arrival");
    const nearAfter = item("near", 120, 0);
    const farAfter = item("far", 420, 0);
    const arrivalItem = item("arrival", 0, 0);
    place(near, nearAfter);
    place(far, farAfter);
    grid.append(near, far, arrival);
    document.body.append(grid);
    const nearAnimate = vi.spyOn(near, "animate");
    const farAnimate = vi.spyOn(far, "animate");

    playLibraryLayoutTransition(grid, {
      before: byId([item("near", 0, 0), item("far", 300, 0)]),
      after: byId([nearAfter, farAfter, arrivalItem]),
      landing: [{ card: arrival, item: arrivalItem }],
      wave: true,
    });

    const nearOptions = nearAnimate.mock.calls[0]?.[1];
    const farOptions = farAnimate.mock.calls[0]?.[1];
    expect(nearOptions).toEqual(expect.objectContaining({ delay: 14 }));
    expect(farOptions).toEqual(expect.objectContaining({ delay: 50 }));
  });

  it("measures an interrupted animation from its current visual position rather than final layout geometry", () => {
    const grid = document.createElement("ul");
    grid.style.margin = "0";
    grid.style.padding = "0";
    const node = card("moved");
    const after = item("moved", 100, 100);
    place(node, after);
    grid.append(node);
    document.body.append(grid);
    const running = node.animate(
      [{ translate: "-30px -20px" }, { translate: "-30px -20px" }],
      { duration: 1000, fill: "both" },
    );
    running.id = "pond-library-layout";
    const cancel = vi.spyOn(running, "cancel");
    const animate = vi.spyOn(node, "animate");

    playLibraryLayoutTransition(grid, {
      before: byId([item("moved", 0, 0)]),
      after: byId([after]),
    });

    expect(cancel).toHaveBeenCalled();
    expect(animate.mock.calls[0]?.[0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ translate: "-30px -20px" }),
      ]),
    );
  });

  it("marks a discrete pane layout change briefly", () => {
    vi.useFakeTimers();
    const root = document.createElement("div");
    root.dataset.slot = "window";
    const viewport = document.createElement("main");
    viewport.dataset.libraryGridViewport = "";
    root.append(viewport);
    document.body.append(root);

    markLibraryLayoutTransition();
    expect(root.hasAttribute("data-layout-transition")).toBe(true);
    vi.advanceTimersByTime(200);
    expect(root.hasAttribute("data-layout-transition")).toBe(false);
  });

  it("finds the scroll correction for the first visible card that survives a re-pack", () => {
    const before = [item("a", 0, 0), item("b", 0, 300), item("c", 0, 700)];
    expect(
      scrollAnchorShift(
        before,
        byId([item("a", 0, 200), item("b", 0, 500), item("c", 0, 900)]),
        650,
      ),
    ).toBe(200);
    expect(
      scrollAnchorShift(
        before,
        byId([item("a", 0, 200), item("c", 0, 900)]),
        650,
      ),
    ).toBe(200);
  });

  it("anchors to a taller visible card rather than a shorter card that ends above the viewport", () => {
    const before = [
      item("tall", 0, 500, 100, 100),
      item("short", 0, 550, 100, 20),
    ];
    expect(
      scrollAnchorShift(
        before,
        byId([item("tall", 0, 600, 100, 100), item("short", 0, 750)]),
        580,
      ),
    ).toBe(100);
  });

  it("checks viewport intersection in layout coordinates", () => {
    expect(itemIntersectsViewport(item("a", 0, 90), 0, 100)).toBe(true);
    expect(itemIntersectsViewport(item("a", 0, 121), 0, 100)).toBe(false);
  });

  it("lets arrivals appear in place under reduced motion", () => {
    document.documentElement.dataset.reduceMotion = "true";
    const grid = document.createElement("ul");
    const node = card("new");
    grid.append(node);
    document.body.append(grid);
    const animate = vi.spyOn(node, "animate");

    playLibraryArrivals(
      mountedLibraryArrivals(grid, ["new"], byId([item("new", 0, 0)])),
    );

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
