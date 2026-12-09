import { describe, expect, it } from "vitest";
import { FOCUS_CHROME, focusRect } from "./focus-rect";

const view = { width: 1440, height: 900 };

describe("focusRect", () => {
  it("opens beside the card, level with it, on the side with more room", () => {
    const card = { left: 520, top: 400, width: 100, height: 50 };
    const rect = focusRect(card, 2, view);
    expect((rect.height - FOCUS_CHROME) * 2).toBeCloseTo(rect.width, 6);
    expect(rect.left).toBe(636);
    expect(rect.top + rect.height / 2).toBeCloseTo(425, 6);
    expect(rect.width).toBeGreaterThan(card.width * 4);
    const onRight = focusRect({ ...card, left: 900 }, 2, view);
    expect(onRight.left + onRight.width).toBe(884);
  });

  it("keeps a card in the middle of the view in sight", () => {
    const card = { left: 660, top: 390, width: 120, height: 120 };
    const rect = focusRect(card, 1, view);
    const overlaps =
      rect.left < card.left + card.width && rect.left + rect.width > card.left;
    expect(overlaps).toBe(false);
  });

  it("grows over the card when neither side has room", () => {
    const narrow = { width: 700, height: 900 };
    const card = { left: 300, top: 400, width: 100, height: 100 };
    const rect = focusRect(card, 1, narrow);
    expect(rect.left + rect.width / 2).toBeCloseTo(350, 6);
  });

  it("leaves most of the view to the neighbourhood around it", () => {
    const rect = focusRect(
      { left: 700, top: 420, width: 40, height: 40 },
      1.5,
      view,
    );
    expect(rect.width).toBeLessThanOrEqual(view.width * 0.42);
    expect(rect.height).toBeLessThanOrEqual(view.height * 0.62);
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
