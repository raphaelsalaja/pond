const CARD_SELECTOR = "[data-library-card]";
const LAYOUT_ANIMATION_ID = "pond-library-layout";
const ARRIVAL_ANIMATION_ID = "pond-library-arrival";
const ARRIVAL_DURATION_MS = 220;
const ARRIVAL_STAGGER_MS = 30;
/** Arrivals after the fifth share its delay, so a big batch lands by 340 ms. */
const ARRIVAL_STAGGER_CAP = 4;
const EASE_OUT = "cubic-bezier(0.23, 1, 0.32, 1)";
const LAYOUT_DURATION_MS = 200;
const SNAPSHOT_MAX_AGE_MS = 500;
const SAME_INTERACTION_MS = 50;

interface LayoutSnapshot {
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

export function beginLibraryLayoutTransition(): void {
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
  const snapshot = cards.size > 0 ? { capturedAt, cards, root } : null;
  pending = snapshot;
  if (!snapshot) return;
  root.dataset.layoutTransition = "";
  /** A change that never re-packs this grid, such as a Save arriving outside the open folder, must not leave the flag set. */
  setTimeout(() => {
    if (pending === snapshot) clearPending();
  }, SNAPSHOT_MAX_AGE_MS);
}

export function completeLibraryLayoutTransition(container: HTMLElement): void {
  const snapshot = pending;
  if (!snapshot) return;
  pending = null;
  delete snapshot.root.dataset.layoutTransition;

  if (now() - snapshot.capturedAt > SNAPSHOT_MAX_AGE_MS) return;
  if (container.closest("[data-slot=window]") !== snapshot.root) return;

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
      {
        composite: "add",
        duration: LAYOUT_DURATION_MS,
        easing: "cubic-bezier(0.165, 0.84, 0.44, 1)",
      },
    );
    animation.id = LAYOUT_ANIMATION_ID;
  }
}

/**
 * Saves that just arrived fade up into their slots while the cards around them slide over (the FLIP above),
 * so a sync reads as things landing rather than the grid jumping. Arrivals stagger top to bottom, 30 ms apart.
 * Under reduced motion they appear in place.
 */
export function playLibraryArrivals(
  container: HTMLElement,
  takeArrival: (id: string) => boolean,
): void {
  const landing: Array<{ card: HTMLElement; rect: DOMRect }> = [];
  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    if (!id || !takeArrival(id)) continue;
    const rect = card.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) landing.push({ card, rect });
  }
  if (landing.length === 0 || reducedMotion()) return;
  landing.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  landing.forEach(({ card }, index) => {
    for (const animation of card.getAnimations()) {
      if (animation.id === ARRIVAL_ANIMATION_ID) animation.cancel();
    }
    const animation = card.animate(
      [
        { opacity: 0, scale: "0.96", transformOrigin: "center" },
        { opacity: 1, scale: "1", transformOrigin: "center" },
      ],
      {
        delay: Math.min(index, ARRIVAL_STAGGER_CAP) * ARRIVAL_STAGGER_MS,
        duration: ARRIVAL_DURATION_MS,
        easing: EASE_OUT,
        fill: "backwards",
      },
    );
    animation.id = ARRIVAL_ANIMATION_ID;
  });
}
