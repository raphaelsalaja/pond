import { ZOOM_GAP, ZOOM_MS, ZOOM_SCALE } from "@shared/library-zoom";

/** Libraries sit side by side, one window wide. `pan` is the one in view: 0 is the Library you left, 1 the next. */
interface View {
  scale: number;
  pan: number;
}

export interface Card {
  element: HTMLElement;
  slot: 0 | 1;
}

export const INSIDE_LAST: View = { scale: 1, pan: 0 };
export const BETWEEN: View = { scale: ZOOM_SCALE, pan: 1 };
export const INSIDE_NEXT: View = { scale: 1, pan: 1 };

const SAMPLES = 48;
/** The camera pulls back a little before it starts to slide. */
const PAN_DELAY = 0.16;
const STIFFNESS = 8;

const spring = (time: number) =>
  1 - (1 + STIFFNESS * time) * Math.exp(-STIFFNESS * time);

/** A critically damped spring from 0 to 1, with its last fraction of travel spread over the curve so it ends on 1. */
function settle(time: number): number {
  return spring(Math.min(1, Math.max(0, time))) / spring(1);
}

const mix = (from: number, to: number, share: number) =>
  from + (to - from) * share;

function viewAt(from: View, to: View, time: number): View {
  const leaving = to.scale < from.scale;
  const panTime = leaving ? (time - PAN_DELAY) / (1 - PAN_DELAY) : time;
  return {
    scale: mix(from.scale, to.scale, settle(time)),
    pan: mix(from.pan, to.pan, settle(panTime)),
  };
}

function place(slot: number, { scale, pan }: View): string {
  const offset = slot - pan;
  return `scale(${scale}) translateX(calc(${offset * 100}% + ${offset * ZOOM_GAP}px))`;
}

export interface CameraMove {
  finished: Promise<void>;
  /** Where the camera is now, so a move that interrupts this one starts from there. */
  view: () => View;
}

/**
 * Moves every card from one view to another on the compositor, and leaves them at the end view.
 * Scale and slide ease apart, which one CSS easing can't do, so the path is sampled into keyframes.
 */
export function moveCamera(
  cards: ReadonlyArray<Card>,
  from: View,
  to: View,
  instant: boolean,
): CameraMove {
  for (const { element, slot } of cards) {
    element.style.transform = place(slot, to);
  }
  if (instant) return { finished: Promise.resolve(), view: () => to };

  const started = performance.now();
  const moves = cards.map(({ element, slot }) =>
    element.animate(
      Array.from({ length: SAMPLES + 1 }, (_, index) => ({
        transform: place(slot, viewAt(from, to, index / SAMPLES)),
      })),
      { duration: ZOOM_MS },
    ),
  );
  return {
    /** A card removed mid-move cancels its animation, which ends the move too. */
    finished: Promise.allSettled(moves.map((move) => move.finished)).then(
      () => undefined,
    ),
    view: () => viewAt(from, to, (performance.now() - started) / ZOOM_MS),
  };
}
