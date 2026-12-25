export const MAX_ATTEMPTS = 5;
const BASE_DELAY_MS = 1000;

/** Doubles the wait after each failed attempt. */
export function retryDelay(attempt: number): number {
  return BASE_DELAY_MS * 2 ** attempt;
}
