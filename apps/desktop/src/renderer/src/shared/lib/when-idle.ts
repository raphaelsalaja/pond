/** Resolves once the app has nothing more urgent to do, or after `timeout` ms however busy it is. */
export function whenIdle(timeout = 2000): Promise<void> {
  return new Promise((resolve) => {
    if (globalThis.requestIdleCallback) {
      globalThis.requestIdleCallback(() => resolve(), { timeout });
    } else {
      setTimeout(resolve, 0);
    }
  });
}
