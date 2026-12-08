import { expect, it } from "vitest";
import { scrollLoopScript, scrollPlan } from "./scroll-plan";

it("reads a few screens for new posts", () => {
  expect(scrollPlan("latest", 1800)).toEqual({
    rounds: 4,
    idleRounds: 4,
    pauseMs: 1800,
    timeoutMs: 60_000,
  });
});

it("gives an older-posts walk time to finish every round", () => {
  const plan = scrollPlan("older", 1800);
  expect(plan.rounds).toBeGreaterThan(100);
  expect(plan.idleRounds).toBeLessThan(plan.rounds);
  expect(plan.timeoutMs).toBeGreaterThan(plan.rounds * plan.pauseMs);
});

it("stops scrolling once the page stops adding posts", () => {
  const script = scrollLoopScript(scrollPlan("older", 1500));
  expect(script).toContain("idle < 5");
  expect(script).toContain("await sleep(1500)");
});
