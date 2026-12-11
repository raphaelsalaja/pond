import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MockInstance } from "vitest";
import {
  clearBulkArrivalExpectation,
  expectBulkArrivals,
} from "@/features/saves";
import { noteArrivals } from "@/features/saves/lib/arrivals";
import type { LayoutGeometry } from "../lib/library-layout-transition";
import { useLibraryLayoutTransition } from "./use-library-layout-transition";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | null = null;
let host: HTMLDivElement | null = null;
let animate: MockInstance<HTMLElement["animate"]>;

function geometry(id: string, top: number): LayoutGeometry {
  return { id, top, left: 0, width: 100, height: 100 };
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
    <ul ref={ref}>
      {items.map((item) => (
        <li key={item.id} data-library-card data-save-id={item.id} />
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

function mount(parent: HTMLElement) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  render([geometry("a", 0), geometry("b", 100), geometry("c", 200)], parent);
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
  beforeEach(() => {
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

  it("animates a re-pack from committed geometry without a pre-mutation arrival snapshot", () => {
    const parent = scroller();
    mount(parent);
    animate.mockClear();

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
});
