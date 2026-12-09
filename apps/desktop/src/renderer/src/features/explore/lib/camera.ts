import type { Camera } from "./cards";

/**
 * How the Explore camera moves: inertial pan after a drag, zoom about a point, and flights between cameras. Everything
 * here is pure, so the motion is tested without a GPU, and the view drives it one frame at a time through the scene.
 */

/** Seconds for a fling's speed to fall to about a third: a short, soft glide rather than a long skate. */
export const FLING_TAU = 0.325;
/** Below this speed in CSS px per second a release doesn't fling at all. */
const FLING_MIN_SPEED = 60;
/** A fling stops once it is slower than this, in CSS px per second. */
const FLING_STOP_SPEED = 8;
/** The farthest a camera zooms in: a card drawn 800 CSS px long. */
const MAX_ZOOM = 4;

export interface ZoomLimits {
  min: number;
  max: number;
}

/** The fit camera's zoom halved is the widest view: the whole map with room around it, and never further. */
export function zoomLimits(fit: Camera): ZoomLimits {
  return { min: fit.zoom / 2, max: MAX_ZOOM };
}

export function clampZoom(zoom: number, limits: ZoomLimits): number {
  return Math.min(limits.max, Math.max(limits.min, zoom));
}

/**
 * The camera zoomed to `zoom` about a point `px`, `py` CSS px from the view's centre: the world point under it stays
 * under it, as on a map.
 */
export function zoomAbout(
  camera: Camera,
  zoom: number,
  px: number,
  py: number,
): Camera {
  return {
    x: camera.x + px / camera.zoom - px / zoom,
    y: camera.y + py / camera.zoom - py / zoom,
    zoom,
  };
}

/** The camera moved by `dx`, `dy` CSS px on screen: dragging the map right shows what was to its left. */
/** The world box the cards span, as `CardSet.bounds` gives it. */
export interface MapBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Keeps the view's centre over the map, so no pan, fling or zoom can leave every card out of sight. */
export function keepOnMap(camera: Camera, bounds: MapBounds): Camera {
  return {
    x: Math.min(Math.max(camera.x, bounds.minX), bounds.maxX),
    y: Math.min(Math.max(camera.y, bounds.minY), bounds.maxY),
    zoom: camera.zoom,
  };
}

export function panBy(camera: Camera, dx: number, dy: number): Camera {
  return {
    x: camera.x - dx / camera.zoom,
    y: camera.y - dy / camera.zoom,
    zoom: camera.zoom,
  };
}

/** Pointer samples during a drag, to read the release speed from the last 100 ms rather than from one noisy event. */
export interface Sample {
  x: number;
  y: number;
  t: number;
}

const SAMPLE_WINDOW_MS = 100;

export interface Velocity {
  /** CSS px per second. */
  vx: number;
  vy: number;
}

export function releaseVelocity(samples: ReadonlyArray<Sample>): Velocity {
  const last = samples.at(-1);
  if (!last) return { vx: 0, vy: 0 };
  const first =
    samples.find((sample) => last.t - sample.t <= SAMPLE_WINDOW_MS) ?? last;
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0) return { vx: 0, vy: 0 };
  const vx = (last.x - first.x) / dt;
  const vy = (last.y - first.y) / dt;
  return Math.hypot(vx, vy) < FLING_MIN_SPEED ? { vx: 0, vy: 0 } : { vx, vy };
}

/**
 * Where a fling has carried the view `t` seconds after release, in CSS px, and whether it is still moving. Speed decays
 * exponentially, so the glide covers `v · τ` in all and eases out without a visible stop.
 */
export interface FlingStep {
  dx: number;
  dy: number;
  moving: boolean;
}

export function flingAt(vx: number, vy: number, t: number): FlingStep {
  const decay = Math.exp(-t / FLING_TAU);
  const travelled = FLING_TAU * (1 - decay);
  return {
    dx: vx * travelled,
    dy: vy * travelled,
    moving: Math.hypot(vx, vy) * decay > FLING_STOP_SPEED,
  };
}

/** The design system's decelerate curve, `--ds-easing-decelerate`, as a function of t in 0–1. */
export function decelerate(t: number): number {
  return cubicBezier(0.165, 0.84, 0.44, 1, t);
}

/** One axis of a cubic Bézier from (0, 0) to (1, 1) with control points `a` and `b`, at parameter `s`. */
function bezierAt(a: number, b: number, s: number): number {
  return 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
}

function cubicBezier(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  t: number,
): number {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  /** Solve x(s) = t by bisection; 24 halvings are finer than a frame can show. */
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 24; i++) {
    const mid = (lo + hi) / 2;
    if (bezierAt(x1, x2, mid) < t) lo = mid;
    else hi = mid;
  }
  return bezierAt(y1, y2, (lo + hi) / 2);
}

/**
 * Seconds a flight between two cameras takes: longer the more of the map it crosses, so a short hop is quick and a
 * jump across the Library still reads as travel, never a teleport.
 */
export function flightSeconds(
  from: Camera,
  to: Camera,
  viewWidth: number,
): number {
  const screens =
    (Math.hypot(to.x - from.x, to.y - from.y) * Math.min(from.zoom, to.zoom)) /
    Math.max(1, viewWidth);
  const zooms = Math.abs(Math.log2(to.zoom / from.zoom));
  return Math.min(0.9, 0.35 + 0.12 * Math.log2(1 + screens) + 0.08 * zooms);
}

/**
 * The camera `k` (0–1, already eased) of the way through a flight. Zoom moves in log space, so each doubling takes the
 * same time, and the centre follows the point of the map that stays fixed on screen while the zoom changes, so
 * flying in reads as moving towards the target rather than sliding past it.
 */
export function flightAt(from: Camera, to: Camera, k: number): Camera {
  const zoom = Math.exp(
    Math.log(from.zoom) + (Math.log(to.zoom) - Math.log(from.zoom)) * k,
  );
  if (Math.abs(to.zoom - from.zoom) < 1e-9) {
    return {
      x: from.x + (to.x - from.x) * k,
      y: from.y + (to.y - from.y) * k,
      zoom,
    };
  }
  /**
   * The screen offset of the target centre shrinks as `1/zoom` grows: keep the share of the remaining offset in step
   * with how far the zoom has travelled, so both arrive together.
   */
  const share = (1 / from.zoom - 1 / zoom) / (1 / from.zoom - 1 / to.zoom);
  return {
    x: from.x + (to.x - from.x) * share,
    y: from.y + (to.y - from.y) * share,
    zoom,
  };
}

/** A keyboard step: arrows move a fifth of the view; plus and minus double and halve the zoom. */
export const KEY_PAN_SHARE = 0.2;
export const KEY_ZOOM_FACTOR = 2;
