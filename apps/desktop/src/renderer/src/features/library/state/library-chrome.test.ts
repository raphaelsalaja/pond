import { beforeAll, describe, expect, it } from "vitest";

const loadChrome = () => import("./library-chrome");

describe("library chrome", () => {
  let chrome: Awaited<ReturnType<typeof loadChrome>>;
  let loadedWidth: number;

  beforeAll(async () => {
    localStorage.clear();
    localStorage.setItem("pond.sidebarWidth", "180");
    chrome = await loadChrome();
    loadedWidth = chrome.libraryChrome.getState().sidebarWidth;
  });

  it("raises old sidebar widths to the tab-safe minimum", () => {
    const { libraryChrome, SIDEBAR_WIDTH_MIN } = chrome;
    expect(loadedWidth).toBe(SIDEBAR_WIDTH_MIN);
    libraryChrome.setSidebarWidth(200);
    expect(libraryChrome.getState().sidebarWidth).toBe(SIDEBAR_WIDTH_MIN);
    expect(localStorage.getItem("pond.sidebarWidth")).toBe(
      String(SIDEBAR_WIDTH_MIN),
    );
  });

  it("raises the column minimums with the zoom so labels keep their room", () => {
    const { detailsMinWidth, sidebarMinWidth } = chrome;
    expect([0.5, 1, 2].map(sidebarMinWidth)).toEqual([220, 220, 352]);
    expect([0.5, 1, 2].map(detailsMinWidth)).toEqual([280, 280, 440]);
  });

  it("preserves the saved sidebar width through closing and reopening", () => {
    const { libraryChrome } = chrome;
    libraryChrome.setSidebarWidth(300);
    libraryChrome.toggleSidebar();
    expect(libraryChrome.getState().sidebarOpen).toBe(false);
    libraryChrome.toggleSidebar();
    expect(libraryChrome.getState().sidebarOpen).toBe(true);
    expect(libraryChrome.getState().sidebarWidth).toBe(300);
    expect(localStorage.getItem("pond.sidebar")).toBe("1");
  });
});
