import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { onFrameOrTimeout } from "./frame-or-timeout";
import type { FrameScheduler } from "./frame-or-timeout";

/** Frames that run only when `draw` is called, like a window that may be hidden. */
function manualFrames() {
  const queued = new Map<number, () => void>();
  let next = 1;
  const frames: FrameScheduler = {
    request(callback) {
      queued.set(next, callback);
      return next++;
    },
    cancel(handle) {
      queued.delete(handle);
    },
  };
  const draw = () => {
    const callbacks = [...queued.values()];
    queued.clear();
    for (const callback of callbacks) callback();
  };
  return { frames, draw, pending: () => queued.size };
}

describe("onFrameOrTimeout", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("runs once on the next frame and drops the timer", () => {
    const { frames, draw } = manualFrames();
    let runs = 0;
    onFrameOrTimeout(() => runs++, 250, frames);
    draw();
    vi.advanceTimersByTime(250);
    expect(runs).toBe(1);
  });

  it("runs after the timeout when no frame comes", () => {
    const { frames, draw, pending } = manualFrames();
    let runs = 0;
    onFrameOrTimeout(() => runs++, 250, frames);
    vi.advanceTimersByTime(249);
    expect(runs).toBe(0);
    vi.advanceTimersByTime(1);
    expect(runs).toBe(1);
    expect(pending()).toBe(0);
    draw();
    expect(runs).toBe(1);
  });
});
