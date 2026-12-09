import { describe, expect, it } from "vitest";
import {
  bulge,
  cardHeight,
  follow,
  DEFAULT_LENS,
  lensSetting,
  lensStrength,
  perspective,
  stacking,
} from "./lens";
import type { Bulge } from "./lens";

const at = (dx: number, dy: number, strength = 1): Bulge =>
  bulge(dx, dy, strength, { dx: 0, dy: 0, scale: 1, lift: 0 });

describe("Explore lens", () => {
  it("grows the card under the pointer most and leaves cards past its edge alone", () => {
    const { grow, radius } = DEFAULT_LENS;
    expect(at(0, 0).scale).toBeCloseTo(1 + grow);
    expect(at(radius * 0.5, 0).scale).toBeLessThan(at(10, 0).scale);
    expect(at(radius, 0)).toEqual({ dx: 0, dy: 0, scale: 1, lift: 0 });
  });

  it("follows the Lens Size and Strength settings, and does nothing at no strength", () => {
    const out = { dx: 0, dy: 0, scale: 1, lift: 0 };
    const wide = lensSetting(320, 2);
    expect(bulge(0, 0, 1, out, wide).scale).toBeCloseTo(3);
    expect(bulge(240, 0, 1, out, wide).scale).toBeGreaterThan(1);
    expect(bulge(240, 0, 1, out).scale).toBe(1);
    const off = lensSetting(160, 0);
    expect(bulge(10, 0, 1, out, off)).toEqual({
      dx: 0,
      dy: 0,
      scale: 1,
      lift: 0,
    });
  });

  it("leans cards away from the pointer and raises the nearest highest", () => {
    const right = at(40, 0);
    const above = at(0, -40);
    expect(right.dx).toBeGreaterThan(0);
    expect(above.dy).toBeLessThan(0);
    expect(at(20, 0).lift).toBeGreaterThan(at(100, 0).lift);
  });

  it("does nothing at no strength", () => {
    expect(at(10, 10, 0)).toEqual({ dx: 0, dy: 0, scale: 1, lift: 0 });
  });

  it("is strongest over small cards and gone over large ones", () => {
    expect(lensStrength(12)).toBe(1);
    expect(lensStrength(120)).toBeGreaterThan(0);
    expect(lensStrength(120)).toBeLessThan(1);
    expect(lensStrength(400)).toBe(0);
  });

  it("follows at the same pace whatever the frame rate", () => {
    const twoHalves = 1 - (1 - follow(10, 0.05)) ** 2;
    expect(twoHalves).toBeCloseTo(follow(10, 0.1));
    expect(follow(10, 0)).toBe(0);
  });
});

describe("depth", () => {
  it("gives each card a fixed height between -1 and 1", () => {
    const heights = Array.from({ length: 500 }, (_, card) => cardHeight(card));
    expect(heights.every((h) => h >= -1 && h <= 1)).toBe(true);
    expect(cardHeight(42)).toBe(cardHeight(42));
    expect(Math.min(...heights)).toBeLessThan(-0.8);
    expect(Math.max(...heights)).toBeGreaterThan(0.8);
  });

  it("grows nearer cards, shrinks further ones, and never grows without end", () => {
    expect(perspective(0, 900)).toBe(1);
    expect(perspective(300, 900)).toBeGreaterThan(1);
    expect(perspective(-300, 900)).toBeLessThan(1);
    expect(perspective(5000, 900)).toBeLessThanOrEqual(1 / 0.15 + 1e-9);
  });

  it("stacks lifted cards above others, and nearer above further only in 3D", () => {
    expect(stacking(1, -1, 2.5)).toBeGreaterThan(stacking(0, 1, 2.5));
    expect(stacking(0, 0.5, 2.5)).toBeGreaterThan(stacking(0, -0.5, 2.5));
    expect(stacking(0, 0.5, 0)).toBe(stacking(0, -0.5, 0));
  });
});
