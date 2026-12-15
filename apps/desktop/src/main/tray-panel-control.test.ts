import { describe, expect, it } from "vitest";
import { trayPanelEnabled } from "./tray-panel-control";

describe("trayPanelEnabled", () => {
  it("uses the custom panel on macOS unless explicitly disabled", () => {
    expect(trayPanelEnabled("darwin", undefined)).toBe(true);
    expect(trayPanelEnabled("darwin", "1")).toBe(true);
    expect(trayPanelEnabled("darwin", "0")).toBe(false);
    expect(trayPanelEnabled("darwin", "false")).toBe(false);
  });

  it("keeps the classic tray on other platforms", () => {
    expect(trayPanelEnabled("win32", undefined)).toBe(false);
    expect(trayPanelEnabled("linux", undefined)).toBe(false);
  });
});
