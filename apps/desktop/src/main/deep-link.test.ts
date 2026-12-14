import { describe, expect, it, vi } from "vitest";
import {
  consumePendingDeepLink,
  deepLinkArg,
  handleDeepLink,
  handleSecondInstance,
  shouldOpenInitialWindow,
} from "./deep-link";

describe("deepLinkArg", () => {
  it("finds a Windows protocol launch argument", () => {
    expect(
      deepLinkArg([
        String.raw`C:\Program Files\Pond\Pond.exe`,
        "pond://settings/general",
      ]),
    ).toBe("pond://settings/general");
  });

  it("ignores unrelated command-line arguments", () => {
    expect(deepLinkArg(["Pond.exe", "--mcp"])).toBeNull();
  });

  it("opens a cold protocol launch even when startup is configured hidden", () => {
    expect(shouldOpenInitialWindow(true, "library")).toBe(true);
    expect(shouldOpenInitialWindow(true, undefined)).toBe(false);
    expect(shouldOpenInitialWindow(false, undefined)).toBe(true);
  });
});

describe("handleDeepLink", () => {
  it("opens the Inbox from pond://inbox", () => {
    expect(handleDeepLink("pond://inbox", null)).toBe("library");
    expect(consumePendingDeepLink()).toBe("/inbox");
  });

  it("opens folders and views at their routes", () => {
    handleDeepLink("pond://folder/f1", null);
    expect(consumePendingDeepLink()).toBe("/folders/f1");
    handleDeepLink("pond://view/v1", null);
    expect(consumePendingDeepLink()).toBe("/views/v1");
  });

  it("opens an Excerpt link at the route that shows its passage, and ignores a malformed one", () => {
    handleDeepLink("pond://excerpt/01JD0000000000000000000000", null);
    expect(consumePendingDeepLink()).toBe(
      "/excerpt/01JD0000000000000000000000",
    );
    expect(handleDeepLink("pond://excerpt/../settings", null)).toBeUndefined();
    expect(consumePendingDeepLink()).toBeNull();
  });

  it("keeps item links on the Save path the renderer opens in place", () => {
    handleDeepLink("pond://item/s1", null);
    expect(consumePendingDeepLink()).toBe("/save/s1");
  });
});

describe("handleSecondInstance", () => {
  it("shows the library window when a second launch has no link", () => {
    const deps = {
      handleDeepLink: vi.fn(),
      getMainWindow: () => null,
      openLibraryWindow: vi.fn(),
    };
    handleSecondInstance(["Pond.exe"], deps);
    expect(deps.handleDeepLink).not.toHaveBeenCalled();
    expect(deps.openLibraryWindow).toHaveBeenCalledTimes(1);
  });

  it("routes a link once and opens the window once", () => {
    const deps = {
      handleDeepLink: () => "library" as const,
      getMainWindow: () => null,
      openLibraryWindow: vi.fn(),
    };
    vi.spyOn(deps, "handleDeepLink");
    handleSecondInstance(["Pond.exe", "pond://settings/general"], deps);
    expect(deps.handleDeepLink).toHaveBeenCalledTimes(1);
    expect(deps.handleDeepLink).toHaveBeenCalledWith(
      "pond://settings/general",
      null,
    );
    expect(deps.openLibraryWindow).toHaveBeenCalledTimes(1);
  });

  it("does not open a window for a link that was ignored", () => {
    const deps = {
      handleDeepLink: () => undefined,
      getMainWindow: () => null,
      openLibraryWindow: vi.fn(),
    };
    handleSecondInstance(["Pond.exe", "pond://nonsense"], deps);
    expect(deps.openLibraryWindow).not.toHaveBeenCalled();
  });
});
