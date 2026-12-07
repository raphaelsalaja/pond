/**
 * Waits on the global clock between a Source's requests. `node:timers/promises` keeps its own timer,
 * which a test's fake clock can't skip, so a list walk there would wait in real time.
 */
export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}
