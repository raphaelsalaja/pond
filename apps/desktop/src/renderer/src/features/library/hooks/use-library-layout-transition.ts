import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import {
  itemIntersectsViewport,
  libraryLayoutMarked,
  mountedLibraryArrivals,
  playLibraryArrivals,
  playLibraryLayoutTransition,
  scrollAnchorShift,
} from "@/features/library/lib/library-layout-transition";
import type { LayoutGeometry } from "@/features/library/lib/library-layout-transition";
import { arrivalBurstActive, takeArrival } from "@/features/saves";

interface CommittedLayout {
  byId: Map<string, LayoutGeometry>;
  mountedIds: Set<string>;
  parent: HTMLElement | null;
}

interface LibraryLayoutTransitionOptions {
  getScrollElement: () => HTMLElement | null;
  scrollMargin: number;
}

function topToBottom(items: Iterable<LayoutGeometry>): Array<LayoutGeometry> {
  return [...items].sort((a, b) => a.top - b.top || a.left - b.left);
}

function mountedSaveIds(container: HTMLElement): Set<string> {
  const ids = new Set<string>();
  for (const card of container.querySelectorAll<HTMLElement>(
    "[data-library-card]",
  )) {
    if (card.dataset.saveId) ids.add(card.dataset.saveId);
  }
  return ids;
}

/**
 * Animates grid re-packs that an arrival or a pane toggle caused, from the last committed layout rather than from a
 * DOM snapshot taken when sync first announces a Save. The query page can therefore land hundreds of milliseconds
 * later without losing the transition, and cards inserted above a scrolled viewport hold the user's scroll position
 * instead of animating underneath them.
 */
export function useLibraryLayoutTransition(
  ref: RefObject<HTMLElement | null>,
  items: Array<LayoutGeometry>,
  options: LibraryLayoutTransitionOptions,
): void {
  const committed = useRef<CommittedLayout | null>(null);
  const { getScrollElement, scrollMargin } = options;

  useLayoutEffect(() => {
    const container = ref.current;
    if (!container) return;
    const parent = getScrollElement();
    const byId = new Map(items.map((item) => [item.id, item]));
    const previous = committed.current;
    const arrivedIds = items.flatMap((item) =>
      takeArrival(item.id) ? [item.id] : [],
    );
    /** Only an arrival, a pane toggle or a Custom Order move glides the grid; a sort, filter, edit or window resize re-packs in place. */
    const deliberate = arrivedIds.length > 0 || libraryLayoutMarked(container);
    /**
     * Scrolling a long Library re-packs the grid with every page it loads. Reading the scroller here lays out every card
     * that just mounted, so a re-pack with nothing to animate measures nothing.
     */
    if (deliberate && previous?.parent === parent) {
      let shared = 0;
      const inserted: Array<LayoutGeometry> = [];
      for (const item of items) {
        if (previous.byId.has(item.id)) shared += 1;
        else inserted.push(item);
      }
      const continuous =
        shared > 0 && shared * 2 >= Math.min(previous.byId.size, items.length);
      if (continuous) {
        const burst = arrivalBurstActive();
        const arrived = new Set(arrivedIds);
        const arrivalInserted = inserted.some((item) => arrived.has(item.id));
        const scrollTop = parent?.scrollTop ?? 0;
        const viewportTop = Math.max(0, scrollTop - scrollMargin);
        const viewportBottom =
          viewportTop + (parent?.clientHeight ?? Number.POSITIVE_INFINITY);
        const landing = mountedLibraryArrivals(
          container,
          arrivedIds,
          byId,
        ).filter(({ item }) =>
          itemIntersectsViewport(item, viewportTop, viewportBottom),
        );
        const arrivalOffscreen =
          arrivalInserted && landing.length === 0 && viewportTop > 1;

        if (parent && arrivalOffscreen) {
          const shift = scrollAnchorShift(
            topToBottom(previous.byId.values()),
            byId,
            viewportTop,
          );
          if (shift !== null && Math.abs(shift) >= 0.5) {
            parent.scrollTop += shift;
          }
        }
        if (!burst && !arrivalOffscreen) {
          playLibraryLayoutTransition(container, {
            before: previous.byId,
            after: byId,
            landing,
            viewportTop,
            viewportBottom,
            wave: arrivedIds.length > 0,
            previouslyMounted: previous.mountedIds,
          });
        }
        playLibraryArrivals(landing, { subdued: burst });
      }
    }

    committed.current = {
      byId,
      mountedIds: mountedSaveIds(container),
      parent,
    };
  }, [ref, items, getScrollElement, scrollMargin]);
}
