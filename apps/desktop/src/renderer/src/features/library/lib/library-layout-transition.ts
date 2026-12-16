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
const LAYOUT_MARK_MS = 200;

export interface LayoutGeometry {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface LandingCard {
  card: HTMLElement;
  item: LayoutGeometry;
}

function reducedMotion(): boolean {
  if (document.documentElement.dataset.reduceMotion === "true") return true;
  return (
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false
  );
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

const layoutMarks = new WeakMap<HTMLElement, number>();
const layoutMarkedAt = new WeakMap<HTMLElement, number>();

/**
 * Pane toggles are discrete layout changes: settled resize observers measure them on the next frame, and the grid
 * re-pack they cause glides. So does moving Saves in a Custom Order. Every other re-pack, such as a sort, a filter
 * or a window resize, snaps.
 */
export function markLibraryLayoutTransition(): void {
  const viewport = document.querySelector<HTMLElement>(
    "[data-library-grid-viewport]",
  );
  const root = viewport?.closest<HTMLElement>("[data-slot=window]");
  if (!root) return;
  root.dataset.layoutTransition = "";
  layoutMarkedAt.set(root, performance.now());
  const existing = layoutMarks.get(root);
  if (existing !== undefined) window.clearTimeout(existing);
  layoutMarks.set(
    root,
    window.setTimeout(() => {
      delete root.dataset.layoutTransition;
      layoutMarks.delete(root);
    }, LAYOUT_MARK_MS),
  );
}

/** Whether a pane toggle marked the window holding this grid within the last `LAYOUT_MARK_MS`. */
export function libraryLayoutMarked(container: HTMLElement): boolean {
  const root = container.closest<HTMLElement>("[data-slot=window]");
  const at = root ? layoutMarkedAt.get(root) : undefined;
  return at !== undefined && performance.now() - at <= LAYOUT_MARK_MS;
}

/** The mounted cards of Saves that just arrived, top to bottom in their final layout positions. */
export function mountedLibraryArrivals(
  container: HTMLElement,
  ids: ReadonlyArray<string>,
  itemsById: ReadonlyMap<string, LayoutGeometry>,
): Array<LandingCard> {
  if (ids.length === 0) return [];
  const arrived = new Set(ids);
  const landing: Array<LandingCard> = [];
  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    if (!id || !arrived.has(id)) continue;
    const item = itemsById.get(id);
    if (item) landing.push({ card, item });
  }
  return landing.sort(
    (a, b) => a.item.top - b.item.top || a.item.left - b.item.left,
  );
}

export function itemIntersectsViewport(
  item: LayoutGeometry,
  viewportTop: number,
  viewportBottom: number,
): boolean {
  return (
    item.width > 0 &&
    item.height > 0 &&
    item.top < viewportBottom &&
    item.top + item.height > viewportTop
  );
}

/**
 * Finds how far the scroll position must move to keep the card at the viewport top stable after items above it re-pack.
 * If that card vanished, the next card below it is the anchor.
 */
export function scrollAnchorShift(
  beforeByTop: ReadonlyArray<Pick<LayoutGeometry, "id" | "top" | "height">>,
  afterById: ReadonlyMap<string, Pick<LayoutGeometry, "top">>,
  localScrollTop: number,
): number | null {
  for (const before of beforeByTop) {
    if (before.top + before.height <= localScrollTop) continue;
    const after = afterById.get(before.id);
    if (after) return after.top - before.top;
  }
  return null;
}

function distanceToLanding(
  item: LayoutGeometry,
  landing: ReadonlyArray<LandingCard>,
): number {
  let best = Infinity;
  const x = item.left + item.width / 2;
  const y = item.top + item.height / 2;
  for (const { item: at } of landing) {
    best = Math.min(
      best,
      Math.hypot(x - (at.left + at.width / 2), y - (at.top + at.height / 2)),
    );
  }
  return best;
}

function layoutAnimations(card: HTMLElement): Array<Animation> {
  return card
    .getAnimations()
    .filter((animation) => animation.id === LAYOUT_ANIMATION_ID);
}

function visualOffset(
  card: HTMLElement,
  containerRect: DOMRect,
  item: LayoutGeometry,
) {
  const rect = card.getBoundingClientRect();
  return {
    x: rect.left - (containerRect.left + item.left),
    y: rect.top - (containerRect.top + item.top),
    scaleX: rect.width / item.width,
    scaleY: rect.height / item.height,
  };
}

export interface LayoutTransitionOptions {
  before: ReadonlyMap<string, LayoutGeometry>;
  after: ReadonlyMap<string, LayoutGeometry>;
  landing?: ReadonlyArray<LandingCard>;
  viewportTop?: number;
  viewportBottom?: number;
  wave?: boolean;
  previouslyMounted?: ReadonlySet<string>;
}

/**
 * Slides mounted cards from their previous committed layout positions to their new ones. Geometry comes from the
 * layout result rather than a pre-mutation DOM snapshot, so an async query refetch cannot make the measurement expire
 * and an in-flight transform cannot contaminate the next measurement.
 */
export function playLibraryLayoutTransition(
  container: HTMLElement,
  options: LayoutTransitionOptions,
): void {
  if (reducedMotion()) return;
  const landing = options.landing ?? [];
  const wave = options.wave === true && landing.length > 0;
  const viewportTop = options.viewportTop ?? -Infinity;
  const viewportBottom = options.viewportBottom ?? Infinity;
  let containerRect: DOMRect | null = null;

  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    const after = id ? options.after.get(id) : undefined;
    if (!id || !after || after.width <= 0 || after.height <= 0) continue;
    if (options.previouslyMounted && !options.previouslyMounted.has(id)) {
      continue;
    }
    if (!itemIntersectsViewport(after, viewportTop, viewportBottom)) continue;

    const animations = layoutAnimations(card);
    const interrupted = animations.some(
      (animation) => animation.playState !== "finished",
    );
    let deltaX: number;
    let deltaY: number;
    let scaleX: number;
    let scaleY: number;
    if (interrupted) {
      containerRect ??= container.getBoundingClientRect();
      const visual = visualOffset(card, containerRect, after);
      deltaX = visual.x;
      deltaY = visual.y;
      scaleX = visual.scaleX;
      scaleY = visual.scaleY;
    } else {
      const before = options.before.get(id);
      if (!before || before.width <= 0 || before.height <= 0) continue;
      deltaX = before.left - after.left;
      deltaY = before.top - after.top;
      scaleX = before.width / after.width;
      scaleY = before.height / after.height;
    }
    for (const animation of animations) animation.cancel();

    const moved = Math.abs(deltaX) >= 0.5 || Math.abs(deltaY) >= 0.5;
    const resized =
      Math.abs(scaleX - 1) >= 0.005 || Math.abs(scaleY - 1) >= 0.005;
    if (!moved && !resized) continue;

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
 * while a light blur clears, 60 ms apart top to bottom. Bulk arrivals use a quieter fade so a long import does not
 * keep dozens of blurred cards on the compositor. Under reduced motion they appear in place.
 */
export function playLibraryArrivals(
  landing: ReadonlyArray<LandingCard>,
  options: { subdued?: boolean } = {},
): void {
  if (landing.length === 0 || reducedMotion()) return;
  landing.forEach(({ card }, index) => {
    for (const animation of card.getAnimations()) {
      if (animation.id === ARRIVAL_ANIMATION_ID) animation.cancel();
    }
    if (options.subdued) {
      const delay = Math.min(index, 3) * 30;
      const reveal = card.animate(
        [
          {
            opacity: 0,
            scale: "0.98",
            translate: "0px 4px",
            transformOrigin: "center",
          },
          {
            opacity: 1,
            scale: "1",
            translate: "0px 0px",
            transformOrigin: "center",
          },
        ],
        { delay, duration: 240, easing: EASE_OUT, fill: "backwards" },
      );
      reveal.id = ARRIVAL_ANIMATION_ID;
      return;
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
