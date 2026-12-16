import { cssVars } from "@pond/ui";
import { isElement } from "@pond/ui/dom";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useMemo, useRef } from "react";
import type { KeyboardEvent, RefObject } from "react";
import {
  buildVirtualBands,
  indicesForVirtualBands,
  PACKED_GRID_BAND_PX,
} from "@/features/library/components/layouts/packed-grid/virtual-bands";
import { useLibrarySaveRadius } from "@/features/library/components/layouts/save-radius";
import { CardThumb, displayTitleForSave } from "@/features/saves";
import {
  primarySelection,
  selection,
  spatialNeighbor,
  useSelectionCursor,
} from "@/features/saves/navigation";
import { matchesBinding, useShortcutBindings } from "@/shared/lib/shortcuts";
import { PREVIEW_GRID_GAP } from "./layout";
import { PREVIEW_GRID_TOP } from "./use-preview-grid";
import type { PreviewGridModel } from "./use-preview-grid";
import styles from "./styles.module.css";

const BAND_OVERSCAN = 1;
const END_THRESHOLD_ITEMS = 24;
const estimateBandSize = () => PACKED_GRID_BAND_PX;

interface PreviewGridProps {
  grid: PreviewGridModel;
  listRef: RefObject<HTMLDivElement | null>;
  grayscale: boolean;
  onOpen: (id: string) => void;
}

/** Every selected Save at once, each at its own shape, like the index sheet in macOS Quick Look. */
export function PreviewGrid({
  grid,
  listRef,
  grayscale,
  onOpen,
}: PreviewGridProps) {
  const { items, saves, contentWidth, contentHeight, popup, loadMore } = grid;
  const scrollRef = useRef<HTMLDivElement>(null);
  const shortcuts = useShortcutBindings();
  const radius = useLibrarySaveRadius();
  const cursor = useSelectionCursor();
  const cursorIndex = Math.max(
    0,
    items.findIndex((item) => item.id === cursor),
  );
  const active = items[cursorIndex];

  const bands = useMemo(
    () => buildVirtualBands(items, contentHeight),
    [contentHeight, items],
  );
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual returns unstable methods by design; the compiler skips memoizing this component.
  const virtualizer = useVirtualizer({
    count: bands.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: estimateBandSize,
    overscan: BAND_OVERSCAN,
    scrollMargin: PREVIEW_GRID_TOP,
    initialRect: popup,
  });
  const onOneScreen =
    PREVIEW_GRID_TOP + contentHeight + PREVIEW_GRID_GAP <= popup.height;
  const mounted = onOneScreen
    ? items.map((_, index) => index)
    : indicesForVirtualBands(bands, virtualizer.getVirtualIndexes());
  const visible =
    active && !mounted.includes(cursorIndex)
      ? [...mounted, cursorIndex]
      : mounted;

  const nearEnd = (mounted.at(-1) ?? 0) >= items.length - END_THRESHOLD_ITEMS;
  useEffect(() => {
    if (nearEnd) loadMore();
  }, [loadMore, nearEnd]);

  /**
   * Takes over from the Save or comparison it replaces. As the preview opens, focus is still in the
   * Library, and the dialog moves it only after noting where to return it.
   */
  useLayoutEffect(() => {
    const list = listRef.current;
    const focused = document.activeElement;
    const replacing =
      focused === document.body ||
      list?.closest("[data-quick-preview]")?.contains(focused);
    if (replacing) list?.focus({ preventScroll: true });
  }, [listRef]);

  const activeTop = active?.top;
  const activeBottom = active && active.top + active.height;
  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || activeTop === undefined || activeBottom === undefined) {
      return;
    }
    if (activeTop < scroller.scrollTop) {
      scroller.scrollTop = activeTop;
      return;
    }
    const bottom =
      PREVIEW_GRID_TOP + activeBottom + PREVIEW_GRID_GAP - popup.height;
    if (bottom > scroller.scrollTop) scroller.scrollTop = bottom;
  }, [activeBottom, activeTop, popup.height]);

  const target = (event: KeyboardEvent): string | null | undefined => {
    if (!active) return undefined;
    const { nativeEvent } = event;
    const pageHeight = popup.height - PREVIEW_GRID_TOP;
    const neighbor = (direction: "up" | "down" | "page-up" | "page-down") =>
      spatialNeighbor(items, active.id, direction, pageHeight);
    if (matchesBinding(nativeEvent, shortcuts, "grid.prev")) {
      return items[cursorIndex - 1]?.id ?? null;
    }
    if (matchesBinding(nativeEvent, shortcuts, "grid.next")) {
      return items[cursorIndex + 1]?.id ?? null;
    }
    if (matchesBinding(nativeEvent, shortcuts, "grid.up")) {
      return neighbor("up");
    }
    if (matchesBinding(nativeEvent, shortcuts, "grid.down")) {
      return neighbor("down");
    }
    if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) {
      return undefined;
    }
    if (event.key === "PageUp") return neighbor("page-up");
    if (event.key === "PageDown") return neighbor("page-down");
    if (event.key === "Home") return items[0]?.id ?? null;
    if (event.key === "End") return items.at(-1)?.id ?? null;
    return undefined;
  };

  return (
    <div
      ref={scrollRef}
      className={styles.scroller}
      style={cssVars({
        "--grid-top": `${PREVIEW_GRID_TOP}px`,
        "--grid-gap": `${PREVIEW_GRID_GAP}px`,
      })}
    >
      <div
        ref={listRef}
        className={styles.grid}
        style={cssVars({
          "--content-width": `${contentWidth}px`,
          "--content-height": `${contentHeight}px`,
          "--card-radius": `${radius}px`,
        })}
        role="listbox"
        aria-label="Selected Saves"
        aria-activedescendant={
          active ? `preview-option-${active.id}` : undefined
        }
        tabIndex={0}
        data-grayscale={grayscale || undefined}
        onClick={(event) => {
          const tile = isElement(event.target)
            ? event.target.closest<HTMLElement>("[data-preview-id]")
            : null;
          if (tile?.dataset.previewId) onOpen(tile.dataset.previewId);
        }}
        onKeyDown={(event) => {
          if (
            active &&
            matchesBinding(event.nativeEvent, shortcuts, "grid.open")
          ) {
            event.preventDefault();
            onOpen(active.id);
            return;
          }
          const next = target(event);
          if (next === undefined) return;
          event.preventDefault();
          if (next === null) return;
          selection.setCursor(next);
          primarySelection.set(next);
        }}
      >
        {visible.map((index) => {
          const item = items[index];
          const save = item && saves.get(item.id);
          if (!item || !save) return null;
          return (
            <div
              key={item.id}
              id={`preview-option-${item.id}`}
              className={styles.tile}
              style={cssVars({
                "--tile-left": `${item.left}px`,
                "--tile-top": `${item.top}px`,
                "--tile-width": `${item.width}px`,
                "--tile-height": `${item.height}px`,
              })}
              role="option"
              aria-label={displayTitleForSave(save)}
              aria-selected={index === cursorIndex}
              aria-posinset={index + 1}
              aria-setsize={grid.order.length}
              data-preview-id={item.id}
            >
              <CardThumb save={save} view="justified" width={item.width} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
