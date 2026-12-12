import type { ExploreLayout } from "@shared/explore-layout";
import { describe, expect, it } from "vitest";
import { createLayoutCache } from "./layout-cache";

function layout(scope: string, arranging = false): ExploreLayout {
  return {
    scope,
    version: "v1",
    ids: ["a", "b"],
    cols: new Int32Array(2),
    rows: new Int32Array(2),
    aspects: new Float32Array(2),
    colors: new Int32Array(2),
    waiting: 0,
    arranging,
  };
}

describe("Explore layout cache", () => {
  it("returns nothing for a scope it hasn't drawn", () => {
    const cache = createLayoutCache();
    expect(cache.read("library")).toBeUndefined();
  });

  it("returns a settled map it was given for the scope", () => {
    const cache = createLayoutCache();
    const map = layout("library");
    cache.write(map);
    expect(cache.read("library")).toBe(map);
  });

  it("doesn't keep a stand-in map still being laid out", () => {
    const cache = createLayoutCache();
    cache.write(layout("library", true));
    expect(cache.read("library")).toBeUndefined();
  });

  it("drops the oldest scope once it outgrows its capacity", () => {
    const cache = createLayoutCache(2);
    cache.write(layout("library"));
    cache.write(layout("folder:one"));
    cache.write(layout("folder:two"));
    expect(cache.read("library")).toBeUndefined();
    expect(cache.read("folder:one")).toBeDefined();
    expect(cache.read("folder:two")).toBeDefined();
  });

  it("rewriting a scope refreshes it rather than ageing it out", () => {
    const cache = createLayoutCache(2);
    cache.write(layout("library"));
    cache.write(layout("folder:one"));
    cache.write(layout("library"));
    cache.write(layout("folder:two"));
    expect(cache.read("library")).toBeDefined();
    expect(cache.read("folder:one")).toBeUndefined();
  });
});
