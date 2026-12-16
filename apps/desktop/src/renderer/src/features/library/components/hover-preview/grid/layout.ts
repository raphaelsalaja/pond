import { packJustified } from "@/features/library/components/layouts/packing";
import type {
  AspectEntry,
  CardLayoutItem,
  CardLayoutResult,
} from "@/features/library/components/layouts/packing";

export const PREVIEW_GRID_GAP = 16;
/** Rows shorter than this stop reading as previews, so a bigger selection scrolls instead. */
export const PREVIEW_GRID_MIN_ROW = 128;
const SCROLL_ROW = 200;
const ROW_STEP = 4;

interface Bounds {
  width: number;
  height: number;
}

interface PreviewGridLayout extends CardLayoutResult {
  width: number;
}

/** Wraps Saves into centered rows of one height, or null when they need more room than `bounds`. */
function packRows(
  entries: ReadonlyArray<AspectEntry>,
  rowHeight: number,
  bounds: Bounds,
  gap: number,
): PreviewGridLayout | null {
  const maxRows = Math.floor((bounds.height + gap) / (rowHeight + gap));
  const rows: Array<{ entries: Array<AspectEntry>; width: number }> = [];
  for (const entry of entries) {
    const width = entry.aspect * rowHeight;
    const row = rows.at(-1);
    if (row && row.width + gap + width <= bounds.width) {
      row.entries.push(entry);
      row.width += gap + width;
    } else {
      if (rows.length === maxRows) return null;
      rows.push({ entries: [entry], width });
    }
  }
  const width = Math.max(...rows.map((row) => row.width));
  const items = rows.flatMap((row, index): Array<CardLayoutItem> => {
    let left = (width - row.width) / 2;
    return row.entries.map((entry) => {
      const item = {
        id: entry.id,
        top: index * (rowHeight + gap),
        left,
        width: entry.aspect * rowHeight,
        height: rowHeight,
        mediaHeight: rowHeight,
      };
      left += item.width + gap;
      return item;
    });
  });
  return {
    items,
    width,
    totalHeight: rows.length * (rowHeight + gap) - gap,
  };
}

/**
 * Lays out a selection at each Save's own shape. The rows are as tall as they can be with
 * everything on one screen; a selection too big for that, or `more` to load, scrolls instead.
 */
export function layoutPreviewGrid(
  entries: ReadonlyArray<AspectEntry>,
  bounds: Bounds,
  more = false,
  gap = PREVIEW_GRID_GAP,
): PreviewGridLayout {
  if (entries.length === 0 || bounds.width <= 0 || bounds.height <= 0) {
    return { items: [], totalHeight: 0, width: 0 };
  }
  if (!more) {
    const widest = Math.max(...entries.map((entry) => entry.aspect));
    const tallest = Math.min(bounds.height, bounds.width / widest);
    for (let row = tallest; row >= PREVIEW_GRID_MIN_ROW; row -= ROW_STEP) {
      const packed = packRows(entries, row, bounds, gap);
      if (packed) return packed;
    }
  }
  return {
    ...packJustified(entries, bounds.width, SCROLL_ROW, gap, 0),
    width: bounds.width,
  };
}
