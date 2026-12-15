import { describe, expect, it } from "vitest";
import {
  suppressesTrayReopen,
  trayPanelArrowPosition,
  trayPanelBounds,
  trayPanelResizeY,
} from "./placement";

const workArea = { x: 0, y: 25, width: 1440, height: 875 };

describe("trayPanelBounds", () => {
  it("centers below the tray icon on its display", () => {
    expect(
      trayPanelBounds({ x: 1000, y: 0, width: 24, height: 24 }, [workArea], {
        width: 368,
        height: 560,
      }),
    ).toEqual({ x: 828, y: 25, width: 368, height: 560 });
  });

  it("slides inward at the right edge", () => {
    const bounds = trayPanelBounds(
      { x: 1420, y: 0, width: 20, height: 24 },
      [workArea],
      { width: 368, height: 560 },
    );
    expect(bounds?.x).toBe(1064);
    expect(bounds?.y).toBe(25);
  });

  it("uses the display nearest the tray icon", () => {
    const external = { x: 1440, y: 25, width: 1200, height: 900 };
    const bounds = trayPanelBounds(
      { x: 2400, y: 0, width: 24, height: 24 },
      [workArea, external],
      { width: 368, height: 560 },
    );
    expect(bounds?.x).toBeGreaterThanOrEqual(1448);
    expect(bounds?.x).toBeLessThanOrEqual(2264);
  });

  it("flips above the anchor when the panel cannot fit below", () => {
    const bottomArea = { x: 0, y: 0, width: 800, height: 700 };
    expect(
      trayPanelBounds({ x: 400, y: 650, width: 20, height: 20 }, [bottomArea], {
        width: 360,
        height: 560,
      })?.y,
    ).toBe(90);
  });
});

describe("trayPanelArrowPosition", () => {
  it("points at the tray icon when the panel is centered below it", () => {
    expect(
      trayPanelArrowPosition(
        { x: 1000, y: 0, width: 24, height: 24 },
        { x: 828, y: 25, width: 368, height: 560 },
      ),
    ).toEqual({ windowX: 184, edge: "top" });
  });

  it("stays inside the rounded corner when the panel slides inward", () => {
    expect(
      trayPanelArrowPosition(
        { x: 1420, y: 0, width: 20, height: 24 },
        { x: 1064, y: 25, width: 368, height: 560 },
      ).windowX,
    ).toBe(334);
  });

  it("flips to the bottom edge when the panel opens above the tray icon", () => {
    expect(
      trayPanelArrowPosition(
        { x: 400, y: 650, width: 20, height: 20 },
        { x: 230, y: 90, width: 360, height: 560 },
      ),
    ).toEqual({ windowX: 180, edge: "bottom" });
  });

  it("remains centered when a very narrow work area leaves no arrow margin", () => {
    expect(
      trayPanelArrowPosition(
        { x: 0, y: 0, width: 20, height: 20 },
        { x: 0, y: 30, width: 40, height: 200 },
      ).windowX,
    ).toBe(20);
  });
});

describe("trayPanelResizeY", () => {
  it("keeps the top edge attached when the panel opens below the tray icon", () => {
    expect(
      trayPanelResizeY({ x: 828, y: 25, width: 368, height: 560 }, 475, "top"),
    ).toBe(25);
  });

  it("keeps the bottom edge attached when the panel opens above the tray icon", () => {
    expect(
      trayPanelResizeY(
        { x: 230, y: 90, width: 360, height: 560 },
        475,
        "bottom",
      ),
    ).toBe(175);
  });
});

describe("suppressesTrayReopen", () => {
  it("swallows only the click that blurred the panel", () => {
    expect(suppressesTrayReopen(1000, 1100)).toBe(true);
    expect(suppressesTrayReopen(1000, 1400)).toBe(false);
    expect(suppressesTrayReopen(0, 1000)).toBe(false);
    expect(suppressesTrayReopen(1000, 900)).toBe(false);
  });
});
