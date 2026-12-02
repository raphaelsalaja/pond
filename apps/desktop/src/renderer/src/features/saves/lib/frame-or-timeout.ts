export interface FrameScheduler {
  request(callback: () => void): number;
  cancel(handle: number): void;
}

const browserFrames: FrameScheduler = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (handle) => cancelAnimationFrame(handle),
};

/**
 * Runs `callback` once, on the next animation frame or after `timeoutMs`,
 * whichever comes first. A hidden or occluded window draws no frames, so the
 * timer keeps work from waiting until the window is shown again.
 */
export function onFrameOrTimeout(
  callback: () => void,
  timeoutMs: number,
  frames: FrameScheduler = browserFrames,
): void {
  let done = false;
  const run = () => {
    if (done) return;
    done = true;
    frames.cancel(frame);
    clearTimeout(timer);
    callback();
  };
  const frame = frames.request(run);
  const timer = setTimeout(run, timeoutMs);
}
