import { useEffect, useLayoutEffect } from "react";
import type { RefObject } from "react";
import {
  beginLibraryLayoutTransition,
  completeLibraryLayoutTransition,
  playLibraryArrivals,
} from "@/features/library/lib/library-layout-transition";
import { onArrivals, takeArrival } from "@/features/saves";

export function useLibraryLayoutTransition<Version>(
  ref: RefObject<HTMLElement | null>,
  layoutVersion: Version,
): void {
  /** Measures the grid before arriving Saves re-pack it, so the cards they push aside slide instead of jumping. */
  useEffect(() => onArrivals(() => beginLibraryLayoutTransition()), []);
  useLayoutEffect(() => {
    void layoutVersion;
    const container = ref.current;
    if (!container) return;
    completeLibraryLayoutTransition(container);
    playLibraryArrivals(container, takeArrival);
  }, [ref, layoutVersion]);
}
