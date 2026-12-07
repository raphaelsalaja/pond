import { expect, it } from "vitest";
import { timeBreaks, timeLabel } from "./timeline";

const at = (hours: number, minutes = 0) =>
  new Date(2026, 9, 20, hours, minutes);

it("stamps the first message and each return after a quiet stretch", () => {
  expect(
    timeBreaks([at(1, 49), at(1, 50), undefined, at(2, 6), at(2, 40)]),
  ).toEqual([true, false, false, false, true]);
});

it("leaves live messages without a time unstamped", () => {
  expect(timeBreaks([undefined, undefined])).toEqual([false, false]);
});

it("names the day relative to now", () => {
  const now = at(21);
  expect(timeLabel(at(1, 49), now)).toMatch(/^Today /);
  expect(timeLabel(new Date(2026, 9, 19, 9), now)).toMatch(/^Yesterday /);
  expect(timeLabel(new Date(2026, 9, 1, 9), now)).toMatch(/^Oct 1, /);
});
