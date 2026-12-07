import { getHeapStatistics } from "node:v8";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CLOSED_WINDOW_RELEASE_MS,
  collectGarbage,
  createClosedWindowMemory,
} from "./closed-window-memory";

function setup() {
  const calls: Array<string> = [];
  const errors: Array<string> = [];
  const memory = createClosedWindowMemory({
    release: [
      () => calls.push("sqlite"),
      () => {
        throw new Error("broken step");
      },
      () => calls.push("gc"),
    ],
    warn: (message) => errors.push(message),
  });
  return { calls, errors, memory };
}

describe("createClosedWindowMemory", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("releases once the window has stayed closed, running every step", () => {
    const { calls, errors, memory } = setup();
    memory.closed();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS - 1);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(calls).toEqual(["sqlite", "gc"]);
    expect(errors).toEqual(["broken step"]);
  });

  it("keeps everything when the window reopens first", () => {
    const { calls, memory } = setup();
    memory.closed();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS / 2);
    memory.opened();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS * 2);
    expect(calls).toEqual([]);
  });

  it("restarts the wait on each close and releases once", () => {
    const { calls, memory } = setup();
    memory.closed();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS / 2);
    memory.closed();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS / 2);
    expect(calls).toEqual([]);
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS);
    expect(calls).toEqual(["sqlite", "gc"]);
  });

  it("does nothing once Pond is quitting", () => {
    const { calls, memory } = setup();
    memory.closed();
    memory.stop();
    memory.closed();
    vi.advanceTimersByTime(CLOSED_WINDOW_RELEASE_MS * 2);
    expect(calls).toEqual([]);
  });
});

/** Fills the heap with arrays nothing keeps, returning how much was in use at the peak. */
function leaveGarbage(): number {
  const garbage = Array.from({ length: 200 }, () =>
    Array.from({ length: 10_000 }, (_, index) => index + 0.5),
  );
  expect(garbage).toHaveLength(200);
  return getHeapStatistics().used_heap_size;
}

describe("collectGarbage", () => {
  it("shrinks a heap left at its peak by garbage", () => {
    const peak = leaveGarbage();
    collectGarbage();
    expect(getHeapStatistics().used_heap_size).toBeLessThan(peak - 8_000_000);
  });
});
