import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import type { MockInstance } from "vitest";
import {
  clearBulkArrivalExpectation,
  expectBulkArrivals,
} from "@/features/saves";
import { noteArrivals } from "@/features/saves/lib/arrivals";
import { markLibraryLayoutTransition } from "../lib/library-layout-transition";
import type { LayoutGeometry } from "../lib/library-layout-transition";
import { useLibraryLayoutTransition } from "./use-library-layout-transition";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let animate: MockInstance<HTMLElement["animate"]>;

function geometry(
  id: string,
  top: number,
  left = 0,
  width = 100,
  height = 100,
): LayoutGeometry {
  return { id, top, left, width, height };
}

function Harness({
  items,
  parent,
}: {
  items: Array<LayoutGeometry>;
  parent: HTMLElement;
}) {
  const ref = useRef<HTMLUListElement>(null);
  useLibraryLayoutTransition(ref, items, {
    getScrollElement: () => parent,
    scrollMargin: 0,
  });
  return (
    <ul ref={ref} style={{ position: "relative", margin: 0, padding: 0 }}>
      {items.map((item) => (
        <li
          key={item.id}
          data-library-card
          data-save-id={item.id}
          style={{
            position: "absolute",
            top: 0,
            left: 0,
            width: item.width,
            height: item.height,
            transform: `translate(${item.left}px, ${item.top}px)`,
          }}
        />
      ))}
    </ul>
  );
}

function render(items: Array<LayoutGeometry>, parent: HTMLElement) {
  act(() => {
    root?.render(<Harness items={items} parent={parent} />);
  });
}

function scroller(): HTMLDivElement {
  const parent = document.createElement("div");
  parent.className = "test-scroller";
  parent.style.height = "200px";
  parent.style.overflowY = "auto";
  const space = document.createElement("div");
  space.style.height = "1000px";
  parent.append(space);
  document.body.append(parent);
  return parent;
}

/** A window like the Library shell: a sidebar that slides open beside the scrolling grid viewport. */
function paneWindow() {
  const shell = document.createElement("div");
  shell.className = "test-scroller";
  shell.dataset.slot = "window";
  Object.assign(shell.style, {
    position: "fixed",
    top: "0px",
    left: "0px",
    display: "flex",
    width: "800px",
    height: "400px",
  });
  const sidebar = document.createElement("aside");
  Object.assign(sidebar.style, {
    flex: "none",
    width: "0px",
    transition: "width 200ms ease-out",
  });
  const viewport = document.createElement("main");
  viewport.dataset.libraryGridViewport = "";
  Object.assign(viewport.style, {
    flex: "1",
    minWidth: "0",
    overflowY: "auto",
  });
  shell.append(sidebar, viewport);
  document.body.append(shell);
  return { sidebar, viewport };
}

function mount(
  parent: HTMLElement,
  items = [geometry("a", 0), geometry("b", 100), geometry("c", 200)],
  container: HTMLElement = document.body,
) {
  host = document.createElement("div");
  container.append(host);
  root = createRoot(host);
  render(items, parent);
}

function insertedLayout() {
  return [
    geometry("new", 0),
    geometry("a", 100),
    geometry("b", 200),
    geometry("c", 300),
  ];
}

describe("useLibraryLayoutTransition", () => {
  /** Arrivals and pane marks are module state timed by `performance.now()`, so each test runs far from the last. */
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });

  afterAll(() => {
    vi.useRealTimers();
  });

  beforeEach(() => {
    vi.advanceTimersByTime(60_000);
    animate = vi.spyOn(HTMLElement.prototype, "animate");
  });

  afterEach(() => {
    act(() => root?.unmount());
    host?.remove();
    root = null;
    host = null;
    vi.restoreAllMocks();
    for (const node of document.querySelectorAll(".test-scroller"))
      node.remove();
  });

  it("animates an arrival's re-pack from committed geometry without a pre-mutation snapshot", () => {
    const parent = scroller();
    mount(parent);
    animate.mockClear();
    noteArrivals(["new"]);

    render(insertedLayout(), parent);

    expect(parent.scrollTop).toBe(0);
    expect(animate).toHaveBeenCalled();
  });

  it("holds the viewport anchor when an insertion lands above a scrolled grid", () => {
    const parent = scroller();
    mount(parent);
    parent.scrollTop = 150;
    animate.mockClear();
    noteArrivals(["new"]);

    render(insertedLayout(), parent);

    expect(parent.scrollTop).toBe(250);
    expect(animate).not.toHaveBeenCalled();
  });

  it("suppresses movement animation during an anticipated bulk import while still anchoring scroll", () => {
    const expectation = expectBulkArrivals(3);
    try {
      const parent = scroller();
      mount(parent);
      parent.scrollTop = 150;
      animate.mockClear();
      noteArrivals(["new"]);

      render(insertedLayout(), parent);

      expect(parent.scrollTop).toBe(250);
      expect(animate).not.toHaveBeenCalled();
    } finally {
      clearBulkArrivalExpectation(expectation);
    }
  });

  it("re-sorts the same Saves in place", () => {
    const parent = scroller();
    mount(parent);
    animate.mockClear();

    render([geometry("c", 0), geometry("a", 100), geometry("b", 200)], parent);

    expect(animate).not.toHaveBeenCalled();
  });

  it("narrows a search or filter in place", () => {
    const parent = scroller();
    mount(parent);
    animate.mockClear();

    render([geometry("a", 0), geometry("c", 100)], parent);

    expect(animate).not.toHaveBeenCalled();
  });

  it("re-packs a width change without a pane mark in place, such as a window resize", () => {
    const { viewport } = paneWindow();
    mount(
      viewport,
      [geometry("a", 0), geometry("b", 0, 120), geometry("c", 0, 240)],
      viewport,
    );
    animate.mockClear();

    render(
      [geometry("a", 0), geometry("b", 0, 120), geometry("c", 120)],
      viewport,
    );

    expect(animate).not.toHaveBeenCalled();
  });

  it("glides the re-pack a pane toggle marks", () => {
    const { viewport } = paneWindow();
    mount(
      viewport,
      [geometry("a", 0), geometry("b", 0, 120), geometry("c", 0, 240)],
      viewport,
    );
    animate.mockClear();

    markLibraryLayoutTransition();
    render(
      [geometry("a", 0), geometry("b", 0, 120), geometry("c", 120)],
      viewport,
    );

    expect(animate).toHaveBeenCalled();
  });

  it("glides from where a card sits on screen while the sidebar slides open, never jumping", () => {
    const { sidebar, viewport } = paneWindow();
    mount(
      viewport,
      [
        geometry("a", 0, 0, 180, 120),
        geometry("b", 0, 200, 180, 120),
        geometry("c", 0, 400, 180, 120),
      ],
      viewport,
    );
    const card = () => {
      const node = viewport.querySelector<HTMLElement>("[data-save-id=b]");
      if (!node) throw new Error("card b is not mounted");
      return node;
    };
    const start = card().getBoundingClientRect();

    markLibraryLayoutTransition();
    act(() => {
      sidebar.style.width = "200px";
      root?.render(
        <Harness
          items={[
            geometry("a", 0, 0, 180, 120),
            geometry("c", 140, 0, 180, 120),
            geometry("b", 140, 200, 180, 120),
          ]}
          parent={viewport}
        />,
      );
    });

    const committed = card().getBoundingClientRect();
    expect(committed.left).toBeCloseTo(start.left, 0);
    expect(committed.top).toBeCloseTo(start.top, 0);

    const motion = document.getAnimations();
    expect(motion.length).toBeGreaterThanOrEqual(2);
    for (const running of motion) {
      running.pause();
      running.currentTime = 100;
    }
    const midway = card().getBoundingClientRect();
    expect(midway.left).toBeGreaterThan(start.left + 1);
    expect(midway.left).toBeLessThan(start.left + 199);
    expect(midway.top).toBeGreaterThan(start.top + 1);
    expect(midway.top).toBeLessThan(start.top + 139);

    for (const running of motion) running.finish();
    const settled = card().getBoundingClientRect();
    expect(settled.left).toBeCloseTo(start.left + 200, 0);
    expect(settled.top).toBeCloseTo(start.top + 140, 0);
  });
});
