import { describe, expect, it } from "vitest";
import { paintedShellLayout } from "./shell-layout";
import type { ShellLayout } from "./shell-layout";

const library: ShellLayout = {
  details: "save",
  railOnly: false,
  sidebarHidden: false,
  leftOpen: true,
  rightOpen: true,
};

const downloads: ShellLayout = {
  details: null,
  railOnly: true,
  sidebarHidden: false,
  leftOpen: false,
  rightOpen: false,
};

describe("painted shell layout", () => {
  it("paints a route change in the incoming route's geometry", () => {
    expect(paintedShellLayout(downloads, library)).toBe(downloads);
    expect(paintedShellLayout(library, downloads)).toBe(library);
  });

  it("keeps a column toggle within one route deferred", () => {
    const closed = { ...library, rightOpen: false };
    expect(paintedShellLayout(closed, library)).toBe(library);
  });
});
