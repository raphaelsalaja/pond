/**
 * The lens under the pointer. Cards near it grow, lean away from it and rise over their neighbours, most at its centre
 * and none at its edge, so a map of tiny cards can be read where the pointer rests without zooming. The lens is
 * strongest when cards are small and fades out as they grow, so a close view sits still. The shader draws it and hit
 * tests use these same functions, so a click lands on the card drawn under it.
 */

/** The Lens Size setting: CSS px from the lens's centre to its edge. */
export const LENS_SIZE = { min: 40, max: 480, initial: 160 } as const;
/** The Lens Strength setting: how much a card at the centre grows, 1 doubling it; 0 turns the lens off. */
export const LENS_POWER = { min: 0, max: 4, initial: 1 } as const;
/** How far a card at the centre leans out at full strength, as a share of its distance from the pointer. */
const LENS_PUSH = 0.35;

/** A lens's reach and pull: its radius in CSS px, how much a card at its centre grows, and how far cards lean out. */
export interface LensSetting {
  radius: number;
  grow: number;
  push: number;
}

/** The lens for a Size and a Strength: cards lean out as far as at full strength once they grow by at least half. */
export function lensSetting(size: number, power: number): LensSetting {
  return {
    radius: Math.max(1, size),
    grow: Math.max(0, power),
    push: LENS_PUSH * Math.min(1, Math.max(0, power) * 2),
  };
}

export const DEFAULT_LENS = lensSetting(LENS_SIZE.initial, LENS_POWER.initial);
/** How much the card under the pointer grows on top of the lens. */
export const HOVER_GROW = 0.15;

/** Full strength while cards are at most this long on screen, in CSS px. */
const LENS_FULL_BELOW = 48;
/** Gone once cards are this long. */
const LENS_OFF_FROM = 220;

/** How strongly the lens acts when every card's longest side is `longestCssPx`, 0–1. */
export function lensStrength(longestCssPx: number): number {
  const t = Math.min(
    1,
    Math.max(
      0,
      (longestCssPx - LENS_FULL_BELOW) / (LENS_OFF_FROM - LENS_FULL_BELOW),
    ),
  );
  return 1 - t * t * (3 - 2 * t);
}

/** What the lens does to one card: how far its centre moves in CSS px, how much it grows, and how high it rises, 0–1. */
export interface Bulge {
  dx: number;
  dy: number;
  scale: number;
  lift: number;
}

/**
 * The lens's effect on a card whose centre is `dx`, `dy` CSS px from the lens, at `strength`. Both falloffs are half a
 * cosine over the radius, the move on the square of the distance and the growth on its cube, so cards right under the
 * pointer grow most while those leaning out stay a ring around them.
 */
export function bulge(
  dx: number,
  dy: number,
  strength: number,
  out: Bulge,
  setting: LensSetting = DEFAULT_LENS,
): Bulge {
  const k = Math.hypot(dx, dy) / setting.radius;
  if (strength <= 0 || setting.grow <= 0 || k >= 1) {
    out.dx = 0;
    out.dy = 0;
    out.scale = 1;
    out.lift = 0;
    return out;
  }
  const move = (Math.cos(k * k * Math.PI) + 1) / 2;
  const grow = (Math.cos(k * k * k * Math.PI) + 1) / 2;
  out.dx = dx * move * setting.push * strength;
  out.dy = dy * move * setting.push * strength;
  out.scale = 1 + grow * setting.grow * strength;
  out.lift = grow * strength;
  return out;
}

/** The share of the way an exponential follow covers in `seconds` at `rate` per second: frame-rate independent. */
export function follow(rate: number, seconds: number): number {
  return 1 - Math.exp(-rate * Math.max(0, seconds));
}

/**
 * Depth, in 3D: each card stands a fixed random height out of the map, -1 to 1 times the Depth setting in card lengths,
 * and the map is seen in perspective from an eye `FOCAL` view heights away. From afar the map looks flat; closer in,
 * near cards grow and slide past far ones as it pans.
 */
export const DEPTH = { min: 0, max: 15, initial: 2.5 } as const;
/** The eye's distance from the map, as a share of the view's height. */
export const FOCAL = 1.1;
/** The least share of the eye's distance a card keeps, so one that reaches the eye never grows without end. */
export const NEAREST = 0.15;
/** Between these shares of the eye's distance, a card nearing the eye fades away, as if passed. */
export const PASSING = [0.55, 0.8] as const;
/** How much a card's lift and its height count when ordering cards on screen. */
export const LIFT_ORDER = 0.6;
export const Z_ORDER = 0.25;

/** A card's height out of the map, -1 to 1: a hash of its index, the same every time. */
export function cardHeight(card: number): number {
  let h = Math.imul(card ^ 0x9e_37_79_b9, 0x85_eb_ca_6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2_b2_ae_35);
  h ^= h >>> 16;
  return ((h >>> 0) / 0xff_ff_ff_ff) * 2 - 1;
}

/** How much a card `rise` CSS px nearer the eye grows when the eye is `focal` CSS px away. */
export function perspective(rise: number, focal: number): number {
  return focal / Math.max(focal - rise, focal * NEAREST);
}

/** The order of cards on screen, highest on top, as the shader's depth has it. */
export function stacking(lift: number, height: number, depth: number): number {
  return LIFT_ORDER * lift + (depth > 0 ? Z_ORDER * height : 0);
}
