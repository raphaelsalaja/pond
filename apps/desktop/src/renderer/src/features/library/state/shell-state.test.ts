import { describe, expect, it } from "vitest";
import {
  gridContentWidth,
  occupiedPaneWidth,
  predictGridWidth,
} from "./shell-state";

describe("grid width prediction", () => {
  it("predicts the final grid width from pane state in the same render", () => {
    const open = occupiedPaneWidth({ sidebarOpen: true, sidebarWidth: 220 });
    const closed = occupiedPaneWidth({ sidebarOpen: false, sidebarWidth: 220 });

    expect(open).toBe(220);
    expect(closed).toBe(0);
    expect(predictGridWidth(600, open, closed)).toBe(820);
  });

  it("measures the content box inside the scroller padding", () => {
    const viewport = document.createElement("div");
    viewport.style.paddingLeft = "24px";
    viewport.style.paddingRight = "12px";
    Object.defineProperties(viewport, {
      offsetWidth: { configurable: true, value: 599 },
      clientWidth: { configurable: true, value: 587 },
    });

    expect(gridContentWidth(viewport)).toBe(551);
  });

  it("does not subtract a scrollbar gutter when none is present", () => {
    const viewport = document.createElement("div");
    viewport.style.paddingLeft = "24px";
    viewport.style.paddingRight = "12px";
    Object.defineProperties(viewport, {
      offsetWidth: { configurable: true, value: 599 },
      clientWidth: { configurable: true, value: 599 },
    });

    expect(gridContentWidth(viewport)).toBe(563);
  });
});
