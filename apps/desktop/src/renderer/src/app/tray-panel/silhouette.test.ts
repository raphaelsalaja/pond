import { describe, expect, it } from "vitest";
import { trayPanelSilhouettePath } from "./silhouette";

const panel = { x: 8, y: 12, width: 352, height: 480 };

describe("tray panel silhouette", () => {
  it("points the top arrow at the tray icon inside the panel", () => {
    const path = trayPanelSilhouettePath({ panel, tipX: 184, edge: "top" });
    expect(path).toContain("Q184 0");
    expect(path).toContain("M24 12");
  });

  it("keeps the arrow inside the rounded corners when clamped", () => {
    const path = trayPanelSilhouettePath({ panel, tipX: 0, edge: "top" });
    expect(path).toContain("Q39.71 0");
  });

  it("mirrors the arrow onto the bottom edge", () => {
    const path = trayPanelSilhouettePath({
      panel: { ...panel, y: 8 },
      tipX: 184,
      edge: "bottom",
    });
    expect(path).toContain("Q184 500");
  });
});
