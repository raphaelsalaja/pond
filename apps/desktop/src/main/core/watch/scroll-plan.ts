import type { WatchDepth } from "./types";

/** How far a scrolling collector reads: a few screens for new posts, or until the page stops growing. */
export interface ScrollPlan {
  rounds: number;
  /** Rounds in a row that add no post before the page counts as finished. */
  idleRounds: number;
  pauseMs: number;
  /** Outlasts every round, so the collector returns what it read before the caller gives up. */
  timeoutMs: number;
}

const LATEST_ROUNDS = 4;
/** About 300 screens: years of posts on most profiles, inside the older-posts watchdog. */
const OLDER_ROUNDS = 150;
const SETTLE_MS = 3000;
const TIMEOUT_SLACK_MS = 30_000;

export function scrollPlan(depth: WatchDepth, pauseMs: number): ScrollPlan {
  const older = depth === "older";
  const rounds = older ? OLDER_ROUNDS : LATEST_ROUNDS;
  return {
    rounds,
    idleRounds: older ? 5 : rounds,
    pauseMs,
    timeoutMs: Math.max(
      60_000,
      SETTLE_MS + rounds * (pauseMs + 500) + TIMEOUT_SLACK_MS,
    ),
  };
}

/** Page script that waits for the first render, then scrolls and calls `collect()` into `links`. */
export function scrollLoopScript(plan: ScrollPlan): string {
  return `
      await sleep(${SETTLE_MS});
      collect();
      let idle = 0;
      for (let i = 0; i < ${plan.rounds} && idle < ${plan.idleRounds}; i += 1) {
        const before = links.length;
        window.scrollBy(0, window.innerHeight * 2);
        await sleep(${plan.pauseMs});
        collect();
        idle = links.length === before ? idle + 1 : 0;
      }`;
}
