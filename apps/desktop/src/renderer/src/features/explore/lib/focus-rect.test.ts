import { describe, expect, it } from "vitest";
import { FOCUS_BAR, focusRect } from "./focus-rect";

const view = { width: 1440, height: 900 };

describe("focusRect", () => {
  it("grows a card where it is, at its picture's aspect", () => {
    const card = { left: 620, top: 400, width: 100, height: 50 };
    const rect = focusRect(card, 2, view);
    expect((rect.height - FOCUS_BAR) * 2).toBeCloseTo(rect.width, 6);
    expect(rect.left + rect.width / 2).toBeCloseTo(670, 6);
    expect(rect.top + rect.height / 2).toBeCloseTo(425, 6);
    expect(rect.width).toBeGreaterThan(card.width * 4);
  });

  it("stays inside the view for a card at its edge", () => {
    const rect = focusRect(
      { left: 1400, top: 860, width: 30, height: 30 },
      1,
      view,
    );
    expect(rect.left + rect.width).toBeLessThanOrEqual(view.width - 48);
    expect(rect.top + rect.height).toBeLessThanOrEqual(view.height - 48);
    expect(rect.left).toBeGreaterThanOrEqual(48);
    expect(rect.top).toBeGreaterThanOrEqual(48);
  });

  it("keeps a tall picture wide enough for its bar", () => {
    const rect = focusRect(
      { left: 700, top: 400, width: 10, height: 100 },
      0.1,
      view,
    );
    expect(rect.width).toBeGreaterThanOrEqual(320);
    expect(rect.height).toBeLessThanOrEqual(view.height - 96);
  });
});
