import { cssVars, Window } from "@pond/ui";
import { useId, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { saveSplit, useSaveSplitWidth } from "@/features/saves/navigation";
import styles from "./styles.module.css";

export { useSaveSplitMemory } from "./memory";

/** The narrowest the viewer gets beside the grid, where its tools still fit in one row. */
export const SAVE_SPLIT_MIN_WIDTH = 440;
/** What the grid keeps beside the widest viewer, room for a column of cards. */
const GRID_MIN_WIDTH = 280;
/** The viewer's share of the row until its edge is dragged. */
const DEFAULT_SHARE = 0.5;

/** The width of the row the pane shares with the grid, kept current as the window resizes. */
function useRowWidth(pane: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const row = pane?.parentElement;
    if (!row) return;
    const measure = () => setWidth(row.getBoundingClientRect().width);
    const observer = new ResizeObserver(measure);
    observer.observe(row);
    measure();
    return () => observer.disconnect();
  }, [pane]);
  return width;
}

/** Publishes the pane's width on the window's center, so the header puts the viewer's tools above it. */
function usePublishedWidth(pane: HTMLElement | null): void {
  useLayoutEffect(() => {
    const center = pane?.closest<HTMLElement>('[data-slot="center"]');
    if (!pane || !center) return;
    const write = () =>
      center.style.setProperty(
        "--save-split-width",
        `${pane.getBoundingClientRect().width}px`,
      );
    const observer = new ResizeObserver(write);
    observer.observe(pane);
    write();
    return () => {
      observer.disconnect();
      center.style.removeProperty("--save-split-width");
    };
  }, [pane]);
}

/**
 * The pane beside the Library grid that holds the open Save while the split
 * is on. Its edge resizes it between a viewing measure and what leaves the
 * grid a column of cards.
 */
export function SaveSplitPane({ children }: { children: ReactNode }) {
  const paneId = useId();
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const stored = useSaveSplitWidth();
  const row = useRowWidth(pane);
  usePublishedWidth(pane);
  const max = Math.max(SAVE_SPLIT_MIN_WIDTH, Math.floor(row - GRID_MIN_WIDTH));
  const clamp = (width: number) =>
    Math.round(Math.min(max, Math.max(SAVE_SPLIT_MIN_WIDTH, width)));
  const width = clamp(stored ?? row * DEFAULT_SHARE);

  return (
    <aside
      ref={setPane}
      id={paneId}
      className={styles.pane}
      aria-label="Save viewer"
      data-save-split=""
      style={
        stored === null
          ? undefined
          : cssVars({ "--save-split-track": `${stored}px` })
      }
    >
      <Window.Handle
        edge="right"
        controls={paneId}
        track="--save-split-track"
        className={styles.handle}
        minWidth={SAVE_SPLIT_MIN_WIDTH}
        maxWidth={max}
        width={width}
        resizeLabel="Resize Viewer"
        onResize={(next) => saveSplit.setWidth(next)}
      />
      <div className={styles.body}>{children}</div>
    </aside>
  );
}
