/**
 * A setting's range in its own units, shown on a slider that reads 0 to 100. The slider eases in along a square, so
 * the low end, where small changes show most, gets most of the travel and the far end still reaches `max`.
 */
export interface Dial {
  min: number;
  max: number;
  initial: number;
}

/** The slider's whole-number reading, 0 to 100. */
export const DIAL_STEPS = 100;

/** The setting a slider reading of `reading` (0 to 100) stands for. */
export function fromDial(dial: Dial, reading: number): number {
  const t = Math.min(1, Math.max(0, reading / DIAL_STEPS));
  return dial.min + (dial.max - dial.min) * t * t;
}

/** The slider reading, 0 to 100, closest to the setting `value`. */
export function toDial(dial: Dial, value: number): number {
  const span = dial.max - dial.min;
  if (span <= 0) return 0;
  const t = Math.min(1, Math.max(0, (value - dial.min) / span));
  return Math.round(Math.sqrt(t) * DIAL_STEPS);
}
