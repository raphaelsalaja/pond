import { useLayoutEffect, useRef } from "react";
import type { RefObject } from "react";
import { playSaveArrivals } from "@/features/library/lib/save-arrival-motion";
import type { ArrivalGeometry } from "@/features/library/lib/save-arrival-motion";
import { takeSaveArrival } from "@/features/saves";

/** How long after it arrives a Save's own re-pack, such as its media size landing, still glides. */
const SETTLE_WINDOW_MS = 5000;

function sameSize(a: ArrivalGeometry, b: ArrivalGeometry): boolean {
  return a.width === b.width && a.height === b.height;
}

/**
 * Animates Saves that main just inserted into this grid, and the cards they push aside. Every
 * other change, such as opening a folder, filtering or the first load, lands without motion.
 */
export function useSaveArrivals(
  ref: RefObject<HTMLElement | null>,
  layout: ReadonlyMap<string, ArrivalGeometry>,
): void {
  const previous = useRef<ReadonlyMap<string, ArrivalGeometry> | null>(null);
  const settling = useRef(new Map<string, number>());

  useLayoutEffect(() => {
    const before = previous.current;
    previous.current = layout;
    if (!before) return;

    const at = performance.now();
    const arrived = new Set<string>();
    for (const id of layout.keys()) {
      if (!before.has(id) && takeSaveArrival(id, at)) arrived.add(id);
    }

    const recent = settling.current;
    let resettled = false;
    for (const [id, since] of recent) {
      const was = before.get(id);
      const now = layout.get(id);
      if (at - since > SETTLE_WINDOW_MS || !now) {
        recent.delete(id);
      } else if (was && !sameSize(was, now)) {
        resettled = true;
      }
    }
    for (const id of arrived) recent.set(id, at);

    const container = ref.current;
    if (!container || (arrived.size === 0 && !resettled)) return;
    playSaveArrivals(container, before, layout, arrived);
  }, [ref, layout]);
}
