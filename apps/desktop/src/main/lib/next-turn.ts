import { setImmediate as immediate } from "node:timers/promises";

/**
 * Lets queued clicks, queries, and paints run before a long pass continues. An `await` on
 * finished work isn't enough, since it resumes before the event loop turns.
 */
export async function nextTurn(): Promise<void> {
  await immediate();
}
