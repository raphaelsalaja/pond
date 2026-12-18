import { describe, expect, it } from "vitest";
import { occupiedPaneWidth, predictGridWidth } from "./shell-state";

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
});
