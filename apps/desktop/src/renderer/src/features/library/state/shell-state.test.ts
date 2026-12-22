import { describe, expect, it } from "vitest";
import {
  estimatedMeasurement,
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

  it("compares pane state with zoom-compensated measurements in the same units", () => {
    expect(predictGridWidth(331.5, 312, 624, 0.5)).toBe(331.5);
    expect(predictGridWidth(1470, 1248, 624, 2)).toBe(1470);
  });

  it.each([0.5, 1, 2])(
    "estimates the first width with the panes at a scale of %s",
    (scale) => {
      const first = estimatedMeasurement(100, scale);
      const rail = 64 * Math.max(1, scale);
      const padding = 48;

      expect(
        predictGridWidth(first.width, first.occupiedWidth, 100, scale),
      ).toBe(window.innerWidth - rail - 100 * scale - padding);
    },
  );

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
