import { reducedLibraryMotion } from "@/features/library/lib/library-layout-transition";
import { findScrollParent } from "@/shared/lib/dom";

const CARD_SELECTOR = "[data-library-card]";
export const ARRIVAL_ENTER_ID = "pond-save-arrival-enter";
export const ARRIVAL_GLIDE_ID = "pond-save-arrival-glide";

/** `--ds-duration-emphasized`: the cards already there open the gap. */
const GLIDE_MS = 250;
/** `--ds-duration-slow`: the new card settles into the gap as it opens. */
const ENTER_MS = 350;
/** `--ds-easing-decelerate`. */
const EASING = "cubic-bezier(0.165, 0.84, 0.44, 1)";
const ENTER_SCALE = 0.97;
const STAGGER_MS = 30;
const STAGGER_TOTAL_MS = 200;
/** Past this many at once a stagger reads as a slow ripple, so the batch arrives together. */
const STAGGER_MAX_CARDS = 24;

export interface ArrivalGeometry {
  top: number;
  left: number;
  width: number;
  height: number;
}

interface Band {
  top: number;
  bottom: number;
}

function inBand(geometry: ArrivalGeometry, band: Band): boolean {
  return (
    geometry.height > 0 &&
    geometry.top < band.bottom &&
    geometry.top + geometry.height > band.top
  );
}

/** The grid-local rows the scroll viewport shows, or null when the grid isn't on screen. */
function visibleBand(container: HTMLElement): Band | null {
  const viewport =
    container.closest<HTMLElement>("[data-library-grid-viewport]") ??
    findScrollParent(container);
  if (!viewport) return null;
  const view = viewport.getBoundingClientRect();
  const grid = container.getBoundingClientRect();
  if (view.height <= 0) return null;
  return { top: view.top - grid.top, bottom: view.bottom - grid.top };
}

/** Delays in reading order, so a batch reads as one event rather than a ripple. */
export function arrivalDelays(
  arrived: ReadonlyArray<{ id: string } & ArrivalGeometry>,
): Map<string, number> {
  const ordered = [...arrived].sort((a, b) => a.top - b.top || a.left - b.left);
  const step =
    ordered.length > STAGGER_MAX_CARDS || ordered.length < 2
      ? 0
      : Math.min(STAGGER_MS, STAGGER_TOTAL_MS / (ordered.length - 1));
  return new Map(
    ordered.map((item, index) => [item.id, Math.round(index * step)]),
  );
}

/**
 * Plays one arrival, or the re-pack right after one: cards already on screen glide from their
 * last slot to their new one, and the Saves that just arrived fade into the space that opens.
 * Glides compose additively, so a second batch landing mid-glide carries each card on from
 * wherever it is drawn.
 */
export function playSaveArrivals(
  container: HTMLElement,
  previous: ReadonlyMap<string, ArrivalGeometry>,
  current: ReadonlyMap<string, ArrivalGeometry>,
  arrived: ReadonlySet<string>,
): void {
  if (reducedLibraryMotion()) return;
  const band = visibleBand(container);
  if (!band) return;

  const entering: Array<{ id: string } & ArrivalGeometry> = [];
  for (const id of arrived) {
    const geometry = current.get(id);
    if (geometry && inBand(geometry, band)) entering.push({ id, ...geometry });
  }
  const delays = arrivalDelays(entering);

  for (const card of container.querySelectorAll<HTMLElement>(CARD_SELECTOR)) {
    const id = card.dataset.saveId;
    if (!id) continue;
    const after = current.get(id);
    if (!after) continue;

    const delay = delays.get(id);
    if (delay !== undefined) {
      card.animate(
        [
          { opacity: 0, scale: `${ENTER_SCALE}` },
          { opacity: 1, scale: "1" },
        ],
        {
          id: ARRIVAL_ENTER_ID,
          delay,
          duration: ENTER_MS,
          easing: EASING,
          fill: "backwards",
        },
      );
      continue;
    }

    const before = previous.get(id);
    if (!before || (!inBand(before, band) && !inBand(after, band))) continue;
    const deltaX = before.left - after.left;
    const deltaY = before.top - after.top;
    const scaleX = after.width > 0 ? before.width / after.width : 1;
    const scaleY = after.height > 0 ? before.height / after.height : 1;
    const moved = Math.abs(deltaX) >= 0.5 || Math.abs(deltaY) >= 0.5;
    const resized =
      Math.abs(scaleX - 1) >= 0.005 || Math.abs(scaleY - 1) >= 0.005;
    if (!moved && !resized) continue;

    card.animate(
      [
        {
          scale: `${scaleX} ${scaleY}`,
          transformOrigin: "top left",
          translate: `${deltaX}px ${deltaY}px`,
        },
        { scale: "1 1", transformOrigin: "top left", translate: "0px 0px" },
      ],
      {
        id: ARRIVAL_GLIDE_ID,
        composite: "add",
        duration: GLIDE_MS,
        easing: EASING,
      },
    );
  }
}
