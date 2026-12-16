import { useLayoutEffect, useRef } from "react";

interface HeldScrollShareOptions {
  getScrollElement: () => HTMLElement | null;
  /** Where the loaded items end, in the scroller's own pixels. */
  loadedEnd: number;
  /** Loaded items plus the room kept for the rest. */
  height: number;
}

/**
 * Pages land taller or shorter than the room kept for them. While the viewport is past every loaded item, hold its
 * share of the list, so the scrollbar stays under the pointer and a jump to the end stays at the end.
 */
export function useHeldScrollShare({
  getScrollElement,
  loadedEnd,
  height,
}: HeldScrollShareOptions): void {
  const scrolled = useRef(0);
  const last = useRef({ loadedEnd, height });

  useLayoutEffect(() => {
    const parent = getScrollElement();
    if (!parent) return;
    const record = () => {
      scrolled.current = parent.scrollTop;
    };
    record();
    parent.addEventListener("scroll", record, { passive: true });
    return () => parent.removeEventListener("scroll", record);
  }, [getScrollElement]);

  useLayoutEffect(() => {
    const previous = last.current;
    last.current = { loadedEnd, height };
    const parent = getScrollElement();
    const grown = height - previous.height;
    if (!parent || grown === 0) return;
    /** A shorter list has already clamped `scrollTop`, so read where it was before. */
    const offset = grown > 0 ? parent.scrollTop : scrolled.current;
    const range = parent.scrollHeight - parent.clientHeight;
    const previousRange = range - grown;
    if (previousRange <= 0 || offset <= previous.loadedEnd) return;
    const top = Math.min(1, offset / previousRange) * range;
    parent.scrollTo({ top, behavior: "instant" });
    scrolled.current = top;
  }, [getScrollElement, height, loadedEnd]);
}
