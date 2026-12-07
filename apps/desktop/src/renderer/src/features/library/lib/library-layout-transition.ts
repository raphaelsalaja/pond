const CARD_SELECTOR = "[data-library-card]";
const LAYOUT_ANIMATION_ID = "pond-library-layout";
const ARRIVAL_ANIMATION_ID = "pond-library-arrival";
/** A new Save settles on a soft spring: a touch past full size, then still, never a wobble. */
const ARRIVAL_DURATION_MS = 560;
const ARRIVAL_STAGGER_MS = 60;
/** Arrivals after the fifth share its delay, so a big batch has started by 240 ms. */
const ARRIVAL_STAGGER_CAP = 4;
/** Cards an arrival pushes aside glide on a calmer spring, rippling out from where it lands. */
const GLIDE_DURATION_MS = 520;
const GLIDE_WAVE_MS_PER_PX = 0.12;
const GLIDE_WAVE_MAX_MS = 140;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const LAYOUT_DURATION_MS = 200;
const SNAPSHOT_MAX_AGE_MS = 500;
const SAME_INTERACTION_MS = 50;

type TransitionKind = "layout" | "arrival";

interface LayoutSnapshot {
  kind: TransitionKind;
  capturedAt: number;
  cards: Map<string, DOMRect>;
  root: HTMLElement;
}

let pending: LayoutSnapshot | null = null;

function now(): number {
  return performance.now();
}

function reducedMotion(): boolean {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
}

function intersects(a: DOMRect, b: DOMRect): boolean {
  return (
    a.width > 0 &&
    a.height > 0 &&
    a.right > b.left &&
    a.left < b.right &&
    a.bottom > b.top &&
    a.top < b.bottom
  );
}

function clearPending(): void {
  if (pending) delete pending.root.dataset.layoutTransition;
  pending = null;
}

/**
 * Samples a critically-light spring (damping ratio `zeta`) into a CSS `linear()` curve, so a WAAPI animation
 * settles like a spring while staying on the compositor.
 */
export function springEasing(zeta: number, samples = 48): string {
  /** Settles to within 0.1 % at t = 1. */
  const omega = 6.9 / zeta;
  const damped = omega * Math.sqrt(1 - zeta * zeta);
  const stops: Array<string> = [];
  for (let i = 0; i <= samples; i += 1) {
    const t = i / samples;
    const decay = Math.exp(-zeta * omega * t);
    const x =
      i === samples
        ? 1
        : 1 -
          decay *
            (Math.cos(damped * t) +
              ((zeta * omega) / damped) * Math.sin(damped * t));
    stops.push(x.toFixed(4));
  }
  return `linear(${stops.join(", ")})`;
}

const SETTLE = springEasing(0.72);
const GLIDE = springEasing(0.88);

export function beginLibraryLayoutTransition(
  kind: TransitionKind = "layout",
): void {
  if (reducedMotion()) {
    clearPending();
    return;
  }

  const viewport = document.querySelector<HTMLElement>(
    "[data-library-grid-viewport]",
  );
  const root = viewport?.closest<HTMLElement>("[data-slot=window]");
  if (!viewport || !root) {
    clearPending();
    return;
  }

  const capturedAt = now();
  if (
    pending?.root === root &&
    capturedAt - pending.capturedAt < SAME_INTERACTION_MS
  ) {
    return;
  }

  const viewportRect = viewport.getBoundingClientRect();
  const cards = new Map<string, DOMRect>();
  for (const card of viewport.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    if (!id) continue;
    const cardRect = card.getBoundingClientRect();
    if (intersects(cardRect, viewportRect)) cards.set(id, cardRect);
  }

  clearPending();
  const snapshot = cards.size > 0 ? { kind, capturedAt, cards, root } : null;
  pending = snapshot;
  if (!snapshot) return;
  root.dataset.layoutTransition = "";
  /** A change that never re-packs this grid, such as a Save arriving outside the open folder, must not leave the flag set. */
  setTimeout(() => {
    if (pending === snapshot) clearPending();
  }, SNAPSHOT_MAX_AGE_MS);
}

export interface LandingCard {
  card: HTMLElement;
  rect: DOMRect;
}

/** The cards of Saves that just arrived, top to bottom; each Save is taken once. */
export function takeLibraryArrivals(
  container: HTMLElement,
  takeArrival: (id: string) => boolean,
): Array<LandingCard> {
  const landing: Array<LandingCard> = [];
  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    if (!id || !takeArrival(id)) continue;
    const rect = card.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) landing.push({ card, rect });
  }
  return landing.sort(
    (a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left,
  );
}

function distanceToLanding(
  rect: DOMRect,
  landing: ReadonlyArray<LandingCard>,
): number {
  let best = Infinity;
  const x = rect.left + rect.width / 2;
  const y = rect.top + rect.height / 2;
  for (const { rect: at } of landing) {
    best = Math.min(
      best,
      Math.hypot(x - (at.left + at.width / 2), y - (at.top + at.height / 2)),
    );
  }
  return best;
}

/**
 * Slides every card that moved from where it was measured to where it is now. Cards pushed aside by arriving
 * Saves glide on a spring, starting a beat later the farther they sit from the arrival, so the grid reflows as
 * one wave instead of every card jumping at once.
 */
export function completeLibraryLayoutTransition(
  container: HTMLElement,
  landing: ReadonlyArray<LandingCard> = [],
): void {
  const snapshot = pending;
  if (!snapshot) return;
  pending = null;
  delete snapshot.root.dataset.layoutTransition;

  if (now() - snapshot.capturedAt > SNAPSHOT_MAX_AGE_MS) return;
  if (container.closest("[data-slot=window]") !== snapshot.root) return;
  const wave = snapshot.kind === "arrival" && landing.length > 0;

  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    const before = id ? snapshot.cards.get(id) : undefined;
    if (!before) continue;

    const after = card.getBoundingClientRect();
    if (after.width <= 0 || after.height <= 0) continue;
    const deltaX = before.left - after.left;
    const deltaY = before.top - after.top;
    const scaleX = before.width / after.width;
    const scaleY = before.height / after.height;
    const moved = Math.abs(deltaX) >= 0.5 || Math.abs(deltaY) >= 0.5;
    const resized =
      Math.abs(scaleX - 1) >= 0.005 || Math.abs(scaleY - 1) >= 0.005;
    if (!moved && !resized) continue;

    for (const animation of card.getAnimations()) {
      if (animation.id === LAYOUT_ANIMATION_ID) animation.cancel();
    }
    const animation = card.animate(
      [
        {
          scale: `${scaleX} ${scaleY}`,
          transformOrigin: "top left",
          translate: `${deltaX}px ${deltaY}px`,
        },
        {
          scale: "1 1",
          transformOrigin: "top left",
          translate: "0px 0px",
        },
      ],
      wave
        ? {
            composite: "add",
            delay: Math.round(
              Math.min(
                distanceToLanding(after, landing) * GLIDE_WAVE_MS_PER_PX,
                GLIDE_WAVE_MAX_MS,
              ),
            ),
            duration: GLIDE_DURATION_MS,
            easing: GLIDE,
            fill: "backwards",
          }
        : {
            composite: "add",
            duration: LAYOUT_DURATION_MS,
            easing: "cubic-bezier(0.165, 0.84, 0.44, 1)",
          },
    );
    animation.id = LAYOUT_ANIMATION_ID;
  }
}

/**
 * Saves that just arrived settle into their slots: they rise a few pixels and grow from 92 % on a soft spring
 * while a light blur clears, 60 ms apart top to bottom. Under reduced motion they appear in place.
 */
export function playLibraryArrivals(landing: ReadonlyArray<LandingCard>): void {
  if (landing.length === 0 || reducedMotion()) return;
  landing.forEach(({ card }, index) => {
    for (const animation of card.getAnimations()) {
      if (animation.id === ARRIVAL_ANIMATION_ID) animation.cancel();
    }
    const delay = Math.min(index, ARRIVAL_STAGGER_CAP) * ARRIVAL_STAGGER_MS;
    const settle = card.animate(
      [
        { scale: "0.92", translate: "0px 10px", transformOrigin: "center" },
        { scale: "1", translate: "0px 0px", transformOrigin: "center" },
      ],
      {
        delay,
        duration: ARRIVAL_DURATION_MS,
        easing: SETTLE,
        fill: "backwards",
      },
    );
    settle.id = ARRIVAL_ANIMATION_ID;
    const reveal = card.animate(
      [
        { opacity: 0, filter: "blur(6px)" },
        { opacity: 1, filter: "blur(0px)" },
      ],
      { delay, duration: 280, easing: EASE_OUT, fill: "backwards" },
    );
    reveal.id = ARRIVAL_ANIMATION_ID;
  });
}
