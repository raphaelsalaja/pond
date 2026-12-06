import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  ARRIVAL_WINDOW_MS,
  noteArrivals,
  onArrivals,
  takeArrival,
} from "./arrivals";

describe("Save arrivals", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["performance"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells listeners before the Saves land, and lets each card take its arrival once", () => {
    const heard: Array<ReadonlyArray<string>> = [];
    const stop = onArrivals((ids) => heard.push(ids));
    noteArrivals(["a", "b"]);
    stop();
    noteArrivals(["c"]);

    expect(heard).toEqual([["a", "b"]]);
    expect(takeArrival("a")).toBe(true);
    expect(takeArrival("a")).toBe(false);
    expect(takeArrival("never")).toBe(false);
  });

  it("ignores a card that mounts after the arrival window, such as one scrolled to later", () => {
    noteArrivals(["late"]);
    vi.advanceTimersByTime(ARRIVAL_WINDOW_MS + 1);
    expect(takeArrival("late")).toBe(false);
  });

  it("does nothing for an empty flush", () => {
    const listener = vi.fn();
    const stop = onArrivals(listener);
    noteArrivals([]);
    stop();
    expect(listener).not.toHaveBeenCalled();
  });
});
