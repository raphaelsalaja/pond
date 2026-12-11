import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadArrivals() {
  return import("./arrivals");
}

let arrivals: Awaited<ReturnType<typeof loadArrivals>>;

describe("Save arrivals", () => {
  beforeEach(async () => {
    vi.resetModules();
    vi.useFakeTimers({ toFake: ["performance"] });
    arrivals = await loadArrivals();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("tells listeners before the Saves land, and lets each card take its arrival once", () => {
    const heard: Array<ReadonlyArray<string>> = [];
    const stop = arrivals.onArrivals((ids) => heard.push(ids));
    arrivals.noteArrivals(["a", "b"]);
    stop();
    arrivals.noteArrivals(["c"]);

    expect(heard).toEqual([["a", "b"]]);
    expect(arrivals.takeArrival("a")).toBe(true);
    expect(arrivals.takeArrival("a")).toBe(false);
    expect(arrivals.takeArrival("never")).toBe(false);
  });

  it("ignores a card that mounts after the arrival window, such as one scrolled to later", () => {
    arrivals.noteArrivals(["late"]);
    vi.advanceTimersByTime(arrivals.ARRIVAL_WINDOW_MS + 1);
    expect(arrivals.takeArrival("late")).toBe(false);
  });

  it("does nothing for an empty flush", () => {
    const listener = vi.fn();
    const stop = arrivals.onArrivals(listener);
    arrivals.noteArrivals([]);
    stop();
    expect(listener).not.toHaveBeenCalled();
  });

  it("detects a drip of arrivals as one burst and lets it cool down", () => {
    arrivals.noteArrivals(["drip-1"]);
    vi.advanceTimersByTime(400);
    arrivals.noteArrivals(["drip-2"]);
    expect(arrivals.arrivalBurstActive()).toBe(false);
    vi.advanceTimersByTime(400);
    arrivals.noteArrivals(["drip-3"]);
    expect(arrivals.arrivalBurstActive()).toBe(true);
    vi.advanceTimersByTime(1499);
    expect(arrivals.arrivalBurstActive()).toBe(true);
    vi.advanceTimersByTime(2);
    expect(arrivals.arrivalBurstActive()).toBe(false);
  });

  it("keeps a small simultaneous batch lively but treats a larger batch as a burst", () => {
    arrivals.noteArrivals(["small-1", "small-2", "small-3", "small-4"]);
    expect(arrivals.arrivalBurstActive()).toBe(false);

    vi.advanceTimersByTime(6000);
    arrivals.noteArrivals([
      "large-1",
      "large-2",
      "large-3",
      "large-4",
      "large-5",
    ]);
    expect(arrivals.arrivalBurstActive()).toBe(true);
  });

  it("treats an anticipated multi-file import as a burst until the import settles", () => {
    expect(arrivals.expectBulkArrivals(2)).toBeNull();
    expect(arrivals.arrivalBurstActive()).toBe(false);
    const expectation = arrivals.expectBulkArrivals(3);
    expect(arrivals.arrivalBurstActive()).toBe(true);
    arrivals.clearBulkArrivalExpectation(expectation);
    expect(arrivals.arrivalBurstActive()).toBe(false);
  });
});
