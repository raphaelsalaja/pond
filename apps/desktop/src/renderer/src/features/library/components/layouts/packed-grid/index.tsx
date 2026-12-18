import { isScrollbarPress } from "@pond/ui/dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ComponentProps, ReactNode } from "react";
import { ArrangeLayer } from "@/features/library/components/layouts/arrange-layer";
import { LibraryGrid } from "@/features/library/components/layouts/grid";
import type { GridLayout } from "@/features/library/components/layouts/grid";
import {
  reservedHeightFor,
  stackSections,
} from "@/features/library/components/layouts/packing";
import type {
  CardLayoutItem,
  CardLayoutResult,
} from "@/features/library/components/layouts/packing";
import { useLibrarySaveRadius } from "@/features/library/components/layouts/save-radius";
import { useLibraryLayoutTransition } from "@/features/library/hooks/use-library-layout-transition";
import {
  SaveCard,
  useDraggedSaveId,
  useMultiSelectActive,
} from "@/features/saves";
import {
  resultNavigation,
  selection,
  useResultTotal,
  useSelectionCursor,
} from "@/features/saves/navigation";
import { UnloadedRoom } from "@/shared/components/unloaded-room";
import { useHeldScrollShare } from "@/shared/hooks/use-held-scroll-share";
import {
  recallScroll,
  recallScrollAnchor,
  rememberScroll,
  rememberScrollAnchor,
  ScrollRestorationContext,
} from "@/shared/hooks/use-scroll-restoration";
import type { ScrollAnchor } from "@/shared/hooks/use-scroll-restoration";
import { findScrollParent } from "@/shared/lib/dom";
import {
  buildVirtualBands,
  indicesForVirtualBands,
  PACKED_GRID_BAND_PX,
} from "./virtual-bands";
import styles from "./styles.module.css";

export type PackedItem = CardLayoutItem;

const END_THRESHOLD_ITEMS = 8;
const BAND_OVERSCAN = 3;
const RUNWAY_BANDS = 6;
const estimateBandSize = () => PACKED_GRID_BAND_PX;
const virtualBandKey = (index: number) => `packed-grid-band-${index}`;
const INITIAL_VIEWPORT_RECT = {
  width: "window" in globalThis ? window.innerWidth : 0,
  height: "window" in globalThis ? window.innerHeight : 1000,
};
const RESTORATION_SETTLE_MS = 750;
const MISSING_ANCHOR_TIMEOUT_MS = 5000;
const ANCHOR_RESTORE_TOLERANCE_PX = 2;

function fallbackCursorId(
  itemsByTop: ReadonlyArray<PackedItem>,
  parent: HTMLElement | null,
  scrollMargin: number,
): string | undefined {
  const localTop = parent ? Math.max(0, parent.scrollTop - scrollMargin) : 0;
  return findScrollAnchor(itemsByTop, localTop)?.item.id;
}

export function findScrollAnchor(
  itemsByTop: ReadonlyArray<PackedItem>,
  localScrollTop: number,
): { item: PackedItem; offset: number } | null {
  if (itemsByTop.length === 0) return null;
  let low = 0;
  let high = itemsByTop.length - 1;
  let best = 0;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    const item = itemsByTop[mid];
    if (!item) break;
    if (item.top <= localScrollTop) {
      best = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const bestItem = itemsByTop[best];
  if (!bestItem) return null;
  while (best > 0 && itemsByTop[best - 1]?.top === bestItem.top) best -= 1;
  const item = itemsByTop[best];
  if (!item) return null;
  return { item, offset: Math.max(0, localScrollTop - item.top) };
}

interface PackedGridProps {
  layout: GridLayout;
  items: Array<PackedItem>;
  totalHeight: number;
  /** Room kept below the items for Saves that haven't loaded yet. */
  reservedHeight?: number;
  onEndReached?: (jumped: boolean) => void;
  renderItem: (item: PackedItem) => ReactNode;
  onRunwayChange?: (itemIndexes: ReadonlyArray<number>) => void;
}

export function surroundingBandIndexes(
  mounted: ReadonlyArray<number>,
  count: number,
  runway = RUNWAY_BANDS,
): Array<number> {
  if (mounted.length === 0 || count <= 0 || runway <= 0) {
    return [];
  }
  const first = Math.min(...mounted);
  const last = Math.max(...mounted);
  const result: Array<number> = [];
  for (let i = Math.max(0, first - runway); i < first; i += 1) {
    result.push(i);
  }
  for (let i = last + 1; i <= Math.min(count - 1, last + runway); i += 1) {
    result.push(i);
  }
  return result;
}

export function PackedGrid({
  layout,
  items,
  totalHeight,
  reservedHeight = 0,
  onEndReached,
  renderItem,
  onRunwayChange,
}: PackedGridProps) {
  const ref = useRef<HTMLUListElement>(null);
  const cursor = useSelectionCursor();
  const activeId = items.some((item) => item.id === cursor)
    ? cursor
    : undefined;
  const draggedId = useDraggedSaveId();
  useLayoutEffect(() => resultNavigation.setLayout(items), [items]);
  const restoration = useContext(ScrollRestorationContext);
  const restorationKey = restoration?.key ?? null;
  const initializedRestorationKey = useRef<string | null | undefined>(
    undefined,
  );
  const activeRestoration = useRef<{
    key: string;
    anchor: ScrollAnchor;
    top: number;
  } | null>(null);
  const restorationSettleTimer = useRef<ReturnType<typeof setTimeout> | null>(
    null,
  );
  if (initializedRestorationKey.current !== restorationKey) {
    initializedRestorationKey.current = restorationKey;
    const anchor = restorationKey ? recallScrollAnchor(restorationKey) : null;
    activeRestoration.current =
      restorationKey && anchor
        ? { key: restorationKey, anchor, top: recallScroll(restorationKey) }
        : null;
  }
  const multiSelectActive = useMultiSelectActive();
  const radius = useLibrarySaveRadius();
  /** SAFETY: React forwards custom properties, but `CSSProperties` has no `--*` keys. */
  const style = useMemo(
    () =>
      ({
        height: `${totalHeight + reservedHeight}px`,
        "--card-radius": `${radius}px`,
      }) as React.CSSProperties,
    [totalHeight, reservedHeight, radius],
  );
  const bands = useMemo(
    () => buildVirtualBands(items, totalHeight),
    [items, totalHeight],
  );
  const itemsByTop = useMemo(
    () => [...items].sort((a, b) => a.top - b.top || a.left - b.left),
    [items],
  );
  const itemById = useMemo(
    () => new Map(items.map((item) => [item.id, item])),
    [items],
  );
  const getScrollElement = useCallback(
    () => restoration?.ref.current ?? findScrollParent(ref.current),
    [restoration],
  );
  const [scrollMargin, setScrollMargin] = useState(0);
  useLibraryLayoutTransition(ref, items, { getScrollElement, scrollMargin });

  useLayoutEffect(() => {
    if (document.activeElement !== ref.current) return;
    if (cursor && itemById.has(cursor)) return;
    const next = fallbackCursorId(itemsByTop, getScrollElement(), scrollMargin);
    if (next && next !== cursor) selection.setCursor(next);
  }, [cursor, getScrollElement, itemById, itemsByTop, scrollMargin]);

  useLayoutEffect(() => {
    const node = ref.current;
    const parent = restoration?.ref.current ?? findScrollParent(node);
    if (!node || !parent) return;

    const measure = () => {
      const parentRect = parent.getBoundingClientRect();
      const gridRect = node.getBoundingClientRect();
      const next = parent.scrollTop + gridRect.top - parentRect.top;
      setScrollMargin((current) =>
        Math.abs(current - next) < 0.5 ? current : next,
      );
    };
    measure();

    const observer =
      "ResizeObserver" in globalThis ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    observer?.observe(parent);
    if (node.parentElement) observer?.observe(node.parentElement);
    window.addEventListener("resize", measure, { passive: true });
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [restoration]);

  useLayoutEffect(() => {
    if (!restoration) return;
    const parent = getScrollElement();
    const active = activeRestoration.current;
    if (!parent || !active || active.key !== restoration.key) return;
    parent.dataset.restoringScroll = "";
    const item = itemById.get(active.anchor.id);
    if (!item) {
      if (restorationSettleTimer.current !== null) {
        clearTimeout(restorationSettleTimer.current);
      }
      restorationSettleTimer.current = setTimeout(() => {
        if (activeRestoration.current !== active) return;
        activeRestoration.current = null;
        delete parent.dataset.restoringScroll;
        restorationSettleTimer.current = null;
      }, MISSING_ANCHOR_TIMEOUT_MS);
      return;
    }
    const target = scrollMargin + item.top + active.anchor.offset;
    const savedTop = active.top;
    const nextTop =
      Math.abs(savedTop - target) <= ANCHOR_RESTORE_TOLERANCE_PX
        ? savedTop
        : target;
    if (parent.scrollTop !== nextTop) parent.scrollTop = nextTop;
    if (nextTop !== savedTop) rememberScroll(restoration.key, nextTop);
    if (restorationSettleTimer.current !== null) {
      clearTimeout(restorationSettleTimer.current);
    }
    restorationSettleTimer.current = setTimeout(() => {
      if (activeRestoration.current !== active) return;
      activeRestoration.current = null;
      delete parent.dataset.restoringScroll;
      restorationSettleTimer.current = null;
    }, RESTORATION_SETTLE_MS);
    return () => {
      if (restorationSettleTimer.current !== null) {
        clearTimeout(restorationSettleTimer.current);
        restorationSettleTimer.current = null;
      }
    };
  }, [getScrollElement, itemById, restoration, scrollMargin]);

  useEffect(() => {
    const parent = getScrollElement();
    if (!parent) return;
    const cancel = () => {
      activeRestoration.current = null;
      if (restorationSettleTimer.current !== null) {
        clearTimeout(restorationSettleTimer.current);
        restorationSettleTimer.current = null;
      }
      delete parent.dataset.restoringScroll;
    };
    const pressed = (event: PointerEvent) => {
      if (isScrollbarPress(event)) cancel();
    };
    parent.addEventListener("pointerdown", pressed);
    parent.addEventListener("wheel", cancel, { passive: true });
    parent.addEventListener("touchstart", cancel, { passive: true });
    return () => {
      parent.removeEventListener("pointerdown", pressed);
      parent.removeEventListener("wheel", cancel);
      parent.removeEventListener("touchstart", cancel);
      if (restorationSettleTimer.current !== null) {
        clearTimeout(restorationSettleTimer.current);
        restorationSettleTimer.current = null;
      }
      delete parent.dataset.restoringScroll;
    };
  }, [getScrollElement]);

  useHeldScrollShare({
    getScrollElement,
    loadedEnd: scrollMargin + totalHeight,
    height: totalHeight + reservedHeight,
  });

  useLayoutEffect(
    () =>
      resultNavigation.registerReveal((id) => {
        const item = itemById.get(id);
        const parent = getScrollElement();
        if (!item || !parent) return;
        const top = scrollMargin + item.top;
        const bottom = top + item.height;
        if (top < parent.scrollTop) {
          parent.scrollTop = top;
        } else if (bottom > parent.scrollTop + parent.clientHeight) {
          parent.scrollTop = Math.max(0, bottom - parent.clientHeight);
        }
        if (resultNavigation.shouldFocus()) {
          ref.current?.focus({ preventScroll: true });
        }
        resultNavigation.didReveal(id);
      }),
    [getScrollElement, itemById, scrollMargin],
  );

  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual returns unstable methods by design; the compiler skips memoizing this component.
  const virtualizer = useVirtualizer({
    count: bands.length,
    getScrollElement,
    estimateSize: estimateBandSize,
    getItemKey: virtualBandKey,
    overscan: BAND_OVERSCAN,
    useFlushSync: false,
    scrollMargin,
    initialOffset: () => {
      if (!restoration) return 0;
      const active = activeRestoration.current;
      const anchor = active?.anchor ?? recallScrollAnchor(restoration.key);
      const savedTop = active?.top ?? recallScroll(restoration.key);
      if (!anchor) return savedTop;
      const item = itemById.get(anchor.id);
      if (!item) return savedTop;
      const anchoredTop = scrollMargin + item.top + anchor.offset;
      return Math.abs(savedTop - anchoredTop) <= ANCHOR_RESTORE_TOLERANCE_PX
        ? savedTop
        : anchoredTop;
    },
    onChange: (instance, sync) => {
      if (!sync || !restoration || instance.scrollOffset === null) {
        return;
      }
      if (activeRestoration.current?.key === restoration.key) {
        return;
      }
      const parent = getScrollElement();
      if (!parent || "restoringScroll" in parent.dataset) return;
      const top = instance.scrollOffset;
      const anchor = findScrollAnchor(
        itemsByTop,
        Math.max(0, top - scrollMargin),
      );
      if (!anchor) return;
      rememberScrollAnchor(restoration.key, top, {
        id: anchor.item.id,
        offset: anchor.offset,
      });
    },
    initialRect: INITIAL_VIEWPORT_RECT,
  });
  const virtualBandIndexes = virtualizer.getVirtualIndexes();
  const mountedIndexes = useMemo(
    () => indicesForVirtualBands(bands, virtualBandIndexes),
    [bands, virtualBandIndexes],
  );
  const visible = useMemo(() => {
    const indexes = mountedIndexes;
    const held = [activeId, draggedId].flatMap((id) => {
      const index = items.findIndex((item) => item.id === id);
      return index >= 0 && !indexes.includes(index) ? [index] : [];
    });
    return held.length > 0
      ? [...new Set([...indexes, ...held])].sort((a, b) => a - b)
      : indexes;
  }, [activeId, draggedId, items, mountedIndexes]);
  const runway = useMemo(() => {
    if (!onRunwayChange) return [];
    const mounted = new Set(visible);
    return indicesForVirtualBands(
      bands,
      surroundingBandIndexes(virtualBandIndexes, bands.length),
    ).filter((index) => !mounted.has(index));
  }, [bands, onRunwayChange, virtualBandIndexes, visible]);
  /** Cards subscribe to their own selection state, so a cursor move must not re-render every visible card. */
  const cards = useMemo(
    () => visible.map((i) => (items[i] ? renderItem(items[i]) : null)),
    [items, renderItem, visible],
  );
  const endReached = useRef(false);

  useEffect(() => {
    onRunwayChange?.(runway);
  }, [onRunwayChange, runway]);

  useEffect(() => {
    const nearEnd =
      (mountedIndexes.at(-1) ?? -1) >= items.length - END_THRESHOLD_ITEMS;
    /** No callback means a page is loading. A jump can land many pages ahead, so each one that arrives asks for the next. */
    if (!nearEnd || !onEndReached) {
      endReached.current = false;
    } else if (!endReached.current) {
      endReached.current = true;
      const parent = getScrollElement();
      onEndReached(
        parent !== null && parent.scrollTop > scrollMargin + totalHeight,
      );
    }
  }, [
    getScrollElement,
    mountedIndexes,
    items.length,
    onEndReached,
    scrollMargin,
    totalHeight,
  ]);

  return (
    <LibraryGrid.Grid
      ref={ref}
      layout={layout}
      multiSelect={multiSelectActive}
      style={style}
      role="listbox"
      aria-label="Saves"
      // oxlint-disable-next-line jsx-a11y/role-supports-aria-props -- aria-description is a global ARIA 1.3 attribute
      aria-description="Arrow keys select Saves. Shift extends the selection. Option or Alt with arrows moves focus without changing selection; Shift+Space toggles the focused Save. Enter opens; Space previews."
      aria-multiselectable="true"
      aria-activedescendant={activeId ? `save-option-${activeId}` : undefined}
      data-save-collection=""
      tabIndex={0}
      onMouseDown={(event) => {
        if (event.target !== event.currentTarget || event.button !== 0) return;
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        /**
         * The list is as tall as the whole result. A gap click would focus it
         * and the browser would scroll the top into view.
         */
        event.preventDefault();
        event.currentTarget.focus({ preventScroll: true });
      }}
      onFocus={(event) => {
        if (event.target !== event.currentTarget) return;
        const cursorId = selection.getCursor();
        const present = cursorId !== null && itemById.has(cursorId);
        if (!present) {
          const next = fallbackCursorId(
            itemsByTop,
            getScrollElement(),
            scrollMargin,
          );
          if (next && next !== cursorId) selection.setCursor(next);
          return;
        }
        void resultNavigation.reveal(cursorId);
      }}
      onKeyDown={(event) => {
        if (
          event.key !== "ContextMenu" &&
          !(event.shiftKey && event.key === "F10")
        ) {
          return;
        }
        const option = activeId
          ? document.getElementById(`save-option-${activeId}`)
          : null;
        if (!option) return;
        event.preventDefault();
        const rect = option.getBoundingClientRect();
        option.dispatchEvent(
          new MouseEvent("contextmenu", {
            bubbles: true,
            clientX: rect.left + rect.width / 2,
            clientY: rect.top + rect.height / 2,
          }),
        );
      }}
    >
      {cards}
    </LibraryGrid.Grid>
  );
}

interface SavePackedGridProps {
  layout: GridLayout;
  items: Array<PackedItem>;
  totalHeight: number;
  remaining?: number;
  onEndReached?: (jumped: boolean) => void;
  lead?: CardLayoutResult;
  divider?: ReactNode;
  related?: CardLayoutResult;
}

/** A heading between sections floats over the packed grid, which leaves it this much room. */
function useDividerHeight(present: boolean) {
  const ref = useRef<HTMLDivElement>(null);
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!present || !node) return;
    const measure = () => setHeight(node.offsetHeight);
    measure();
    const observer =
      "ResizeObserver" in globalThis ? new ResizeObserver(measure) : null;
    observer?.observe(node);
    return () => observer?.disconnect();
  }, [present]);
  return [ref, present ? height : 0] as const;
}

type CardSlot = ComponentProps<typeof SaveCard>["slot"];

function cardSlot(item: PackedItem): CardSlot {
  return {
    width: item.width,
    height: item.height,
    previewHeight: item.mediaHeight,
    top: item.top,
    left: item.left,
  };
}

function sameSlot(slot: CardSlot, item: PackedItem): boolean {
  return (
    slot.width === item.width &&
    slot.height === item.height &&
    slot.previewHeight === item.mediaHeight &&
    slot.top === item.top &&
    slot.left === item.left
  );
}

/**
 * Every re-pack makes new items, even when one Save's data changed and no card moved, such as
 * each enrichment write during ingest. Keeping a card's slot object while its geometry is the
 * same lets `memo(SaveCard)` skip every card that didn't move.
 */
export function useCardSlots(
  items: ReadonlyArray<PackedItem>,
): ReadonlyMap<string, CardSlot> {
  const [cache, setCache] = useState<{
    items: ReadonlyArray<PackedItem>;
    slots: ReadonlyMap<string, CardSlot>;
  }>(() => ({ items: [], slots: new Map() }));
  if (cache.items === items) return cache.slots;
  const slots = new Map<string, CardSlot>();
  for (const item of items) {
    const previous = cache.slots.get(item.id);
    slots.set(
      item.id,
      previous && sameSlot(previous, item) ? previous : cardSlot(item),
    );
  }
  setCache({ items, slots });
  return slots;
}

export function SavePackedGrid({
  layout,
  items: restItems,
  totalHeight: restHeight,
  remaining = 0,
  onEndReached,
  lead,
  divider,
  related,
}: SavePackedGridProps) {
  const hasDivider = divider !== null && divider !== undefined;
  const [dividerRef, dividerHeight] = useDividerHeight(hasDivider);
  const [headingRef, headingHeight] = useDividerHeight(related !== undefined);
  const { items, totalHeight, dividerTop, relatedTop } = useMemo(() => {
    const main = stackSections(
      lead,
      { items: restItems, totalHeight: restHeight },
      dividerHeight,
    );
    if (!related) return { ...main, relatedTop: 0 };
    const { dividerTop: end, ...all } = stackSections(
      main,
      related,
      headingHeight,
    );
    return { ...all, dividerTop: main.dividerTop, relatedTop: end };
  }, [lead, restItems, restHeight, related, dividerHeight, headingHeight]);
  const leadCount = lead?.items.length ?? 0;
  const contents = useMemo(
    () => items.slice(leadCount, leadCount + restItems.length),
    [items, leadCount, restItems.length],
  );
  const reservedHeight = reservedHeightFor(
    remaining,
    restItems.length > 0 ? { items: restItems, totalHeight: restHeight } : lead,
  );
  const total = useResultTotal();
  const positions = useMemo(
    () => new Map(items.map((item, index) => [item.id, index + 1])),
    [items],
  );
  const setSize = Math.max(items.length, total);
  const slots = useCardSlots(items);
  const renderItem = useCallback(
    (it: PackedItem) => (
      <SaveCard
        key={it.id}
        id={it.id}
        view={layout}
        position={positions.get(it.id)}
        total={setSize}
        slot={slots.get(it.id) ?? cardSlot(it)}
      />
    ),
    [layout, positions, setSize, slots],
  );
  return (
    <LibraryGrid.Sections>
      <PackedGrid
        layout={layout}
        items={items}
        totalHeight={totalHeight}
        reservedHeight={reservedHeight}
        onEndReached={onEndReached}
        renderItem={renderItem}
      />
      <ArrangeLayer
        layout={layout}
        items={contents}
        complete={remaining === 0}
      />
      {reservedHeight > 0 ? (
        <UnloadedRoom
          className={styles.unloaded}
          style={{ top: totalHeight, height: reservedHeight }}
        />
      ) : null}
      {hasDivider ? (
        <LibraryGrid.Divider ref={dividerRef} style={{ top: dividerTop }}>
          {divider}
        </LibraryGrid.Divider>
      ) : null}
      {related ? (
        <LibraryGrid.Divider ref={headingRef} style={{ top: relatedTop }}>
          <h2
            className={styles.related}
            data-first={relatedTop === 0 ? "" : undefined}
          >
            Related
          </h2>
        </LibraryGrid.Divider>
      ) : null}
    </LibraryGrid.Sections>
  );
}
