import { afterEach, describe, expect, it } from "vitest";
import {
  clearSaveArrivals,
  noteSaveArrival,
  takeSaveArrival,
} from "./arrivals";

describe("save arrivals", () => {
  afterEach(() => clearSaveArrivals());

  it("plays a fresh arrival once", () => {
    noteSaveArrival("a", 1000);
    expect(takeSaveArrival("a", 1200)).toBe(true);
    expect(takeSaveArrival("a", 1300)).toBe(false);
  });

  it("ignores Saves that were never inserted", () => {
    expect(takeSaveArrival("old", 1000)).toBe(false);
  });

  it("lets a stale arrival land without motion", () => {
    noteSaveArrival("a", 1000);
    expect(takeSaveArrival("a", 7000)).toBe(false);
  });
});
