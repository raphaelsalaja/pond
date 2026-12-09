import { describe, expect, it } from "vitest";
import { fromDial, toDial } from "./dial";
import { SPACING } from "./figures";
import { GROUP_SPACING } from "./groups";
import { DEPTH } from "./lens";

describe("dials", () => {
  it("reads the ends of a range as 0 and 100", () => {
    const dial = { min: 0.25, max: 8, initial: 1 };
    expect(fromDial(dial, 0)).toBe(0.25);
    expect(fromDial(dial, 100)).toBe(8);
    expect(toDial(dial, 0.25)).toBe(0);
    expect(toDial(dial, 8)).toBe(100);
  });

  it("keeps readings outside 0 to 100 inside the range", () => {
    const dial = { min: 0, max: 3, initial: 0.25 };
    expect(fromDial(dial, -20)).toBe(0);
    expect(fromDial(dial, 140)).toBe(3);
    expect(toDial(dial, 9)).toBe(100);
  });

  it("gives the low end most of the travel", () => {
    const dial = { min: 0, max: 15, initial: 2.5 };
    expect(fromDial(dial, 50)).toBeLessThan(15 / 2);
  });

  it("round-trips every whole reading", () => {
    for (const dial of [SPACING, DEPTH, GROUP_SPACING]) {
      const drift = Array.from(
        { length: 101 },
        (_, reading) => toDial(dial, fromDial(dial, reading)) - reading,
      );
      expect(drift.every((d) => d === 0)).toBe(true);
    }
  });

  it("starts every slider in its lower half, with room to grow", () => {
    const readings = [SPACING, DEPTH, GROUP_SPACING].map((dial) =>
      toDial(dial, dial.initial),
    );
    expect(readings.every((r) => r > 10 && r < 50)).toBe(true);
  });
});
