import { describe, expect, it } from "vitest";
import {
  clampZoom,
  decelerate,
  flightAt,
  flightSeconds,
  flingAt,
  FLING_TAU,
  keepOnMap,
  panBy,
  releaseVelocity,
  zoomAbout,
  zoomLimits,
} from "./camera";

describe("zoomAbout", () => {
  it("keeps the world point under the pointer still", () => {
    const camera = { x: 100, y: -40, zoom: 0.5 };
    const px = 120;
    const py = -80;
    const before = {
      x: camera.x + px / camera.zoom,
      y: camera.y + py / camera.zoom,
    };
    const next = zoomAbout(camera, 2, px, py);
    expect(next.zoom).toBe(2);
    expect(next.x + px / next.zoom).toBeCloseTo(before.x, 9);
    expect(next.y + py / next.zoom).toBeCloseTo(before.y, 9);
  });

  it("zooms no wider than half the fit and no closer than four times", () => {
    const limits = zoomLimits({ x: 0, y: 0, zoom: 0.02 });
    expect(clampZoom(0.001, limits)).toBe(0.01);
    expect(clampZoom(10, limits)).toBe(4);
  });
});

describe("keepOnMap", () => {
  const bounds = { minX: -100, minY: 0, maxX: 500, maxY: 300 };

  it("holds the view's centre over the map", () => {
    expect(keepOnMap({ x: -900, y: 9000, zoom: 2 }, bounds)).toEqual({
      x: -100,
      y: 300,
      zoom: 2,
    });
  });

  it("leaves a camera already over the map alone", () => {
    const camera = { x: 40, y: 120, zoom: 0.5 };
    expect(keepOnMap(camera, bounds)).toEqual(camera);
  });
});

describe("panBy", () => {
  it("moves the map with the pointer", () => {
    expect(panBy({ x: 0, y: 0, zoom: 2 }, 40, -20)).toEqual({
      x: -20,
      y: 10,
      zoom: 2,
    });
  });
});

describe("fling", () => {
  it("reads the release speed from the last 100 ms", () => {
    const samples = [
      { x: 0, y: 0, t: 0 },
      { x: 500, y: 0, t: 50 },
      { x: 510, y: 0, t: 200 },
      { x: 560, y: 20, t: 250 },
    ];
    const { vx, vy } = releaseVelocity(samples);
    expect(vx).toBeCloseTo(1000, 6);
    expect(vy).toBeCloseTo(400, 6);
  });

  it("doesn't fling a slow release", () => {
    expect(
      releaseVelocity([
        { x: 0, y: 0, t: 0 },
        { x: 2, y: 0, t: 80 },
      ]),
    ).toEqual({ vx: 0, vy: 0 });
  });

  it("glides v·τ in all, easing out until it stops", () => {
    const early = flingAt(2000, 0, 0.1);
    const late = flingAt(2000, 0, 4);
    expect(early.dx).toBeGreaterThan(0);
    expect(early.moving).toBe(true);
    expect(late.dx).toBeCloseTo(2000 * FLING_TAU, 0);
    expect(late.moving).toBe(false);
    /** Each step covers less than the one before. */
    const steps = [0, 0.05, 0.1, 0.15].map((t) => flingAt(2000, 0, t).dx);
    expect(steps[2]! - steps[1]!).toBeLessThan(steps[1]! - steps[0]!);
  });
});

describe("flights", () => {
  const from = { x: 0, y: 0, zoom: 0.05 };
  const to = { x: 4000, y: -2000, zoom: 1 };

  it("starts and ends on the two cameras", () => {
    expect(flightAt(from, to, 0)).toEqual(from);
    const end = flightAt(from, to, 1);
    expect(end.x).toBeCloseTo(to.x, 6);
    expect(end.y).toBeCloseTo(to.y, 6);
    expect(end.zoom).toBeCloseTo(to.zoom, 9);
  });

  it("zooms at an even pace in log space", () => {
    const mid = flightAt(from, to, 0.5);
    expect(mid.zoom).toBeCloseTo(Math.sqrt(from.zoom * to.zoom), 9);
  });

  it("keeps the target in view on the way in", () => {
    /** The target's distance from the view centre, in CSS px, only shrinks. */
    let last = Number.POSITIVE_INFINITY;
    for (let k = 0; k <= 1; k += 0.05) {
      const camera = flightAt(from, to, k);
      const offset = Math.hypot(to.x - camera.x, to.y - camera.y) * camera.zoom;
      expect(offset).toBeLessThanOrEqual(last + 1e-6);
      last = offset;
    }
  });

  it("takes longer across the map than for a short hop, and under a second", () => {
    const hop = flightSeconds(
      { x: 0, y: 0, zoom: 1 },
      { x: 100, y: 0, zoom: 1 },
      1440,
    );
    const far = flightSeconds(from, to, 1440);
    expect(hop).toBeGreaterThanOrEqual(0.35);
    expect(far).toBeGreaterThan(hop);
    expect(far).toBeLessThanOrEqual(0.9);
  });

  it("eases out on the design system's decelerate curve", () => {
    expect(decelerate(0)).toBe(0);
    expect(decelerate(1)).toBe(1);
    expect(decelerate(0.5)).toBeGreaterThan(0.75);
  });
});
