import { Button } from "@pond/ui";
import { useVirtualizer } from "@tanstack/react-virtual";
import { useEffect, useLayoutEffect, useRef } from "react";
import { CardThumb } from "@/features/saves";
import {
  openSave,
  resultNavigation,
  useLoadedResults,
} from "@/features/saves/navigation";
import { pool, useSave } from "@/features/saves/pool";
import styles from "./styles.module.css";

/** Each thumbnail's height; its width follows the Save's shape. */
export const FILMSTRIP_THUMB_HEIGHT = 64;
const GAP = 6;
/** The widest and narrowest a thumbnail gets, as a share of its height, so a panorama or a tall crop stays a thumbnail. */
const MIN_ASPECT = 0.5;
const MAX_ASPECT = 2;
/** How close to the end of the loaded results the strip asks for the next page. */
const END_THRESHOLD = 8;

/** A thumbnail's width at the strip's height, keeping the Save's shape. */
export function thumbWidth(id: string): number {
  const save = pool.get(id);
  const aspect =
    save?.width && save.height && save.width > 0 && save.height > 0
      ? save.width / save.height
      : 1;
  const clamped = Math.min(MAX_ASPECT, Math.max(MIN_ASPECT, aspect));
  return Math.round(FILMSTRIP_THUMB_HEIGHT * clamped);
}

function Thumb({
  id,
  current,
  left,
  width,
}: {
  id: string;
  current: boolean;
  left: number;
  width: number;
}) {
  const save = useSave(id);
  return (
    <li className={styles.item} style={{ translate: `${left}px 0`, width }}>
      <Button
        variant="bare"
        className={styles.thumb}
        aria-label={save?.title || "Untitled"}
        aria-current={current || undefined}
        tabIndex={current ? 0 : -1}
        data-filmstrip-id={id}
        onClick={() => {
          if (!current) openSave(id, { replace: true });
        }}
      >
        {save ? <CardThumb save={save} width={width} /> : null}
      </Button>
    </li>
  );
}

/**
 * A strip of the grid's results below the open Save. Choosing a thumbnail
 * shows it above; stepping in the viewer keeps the strip on the Save it shows.
 * It loads the grid's next page as it nears the end of what is loaded.
 */
export function Filmstrip({ saveId }: { saveId: string }) {
  const ids = useLoadedResults();
  const scroller = useRef<HTMLDivElement>(null);
  // oxlint-disable-next-line react/incompatible-library -- TanStack Virtual returns unstable methods by design; the compiler skips memoizing this component.
  const virtualizer = useVirtualizer({
    horizontal: true,
    count: ids.length,
    getScrollElement: () => scroller.current,
    estimateSize: (index) => thumbWidth(ids[index] ?? "") + GAP,
    getItemKey: (index) => ids[index] ?? index,
    overscan: 6,
    paddingStart: GAP,
    paddingEnd: GAP,
  });
  const items = virtualizer.getVirtualItems();
  const lastIndex = items.at(-1)?.index ?? -1;

  useEffect(() => {
    if (ids.length === 0 || lastIndex < ids.length - END_THRESHOLD) return;
    void resultNavigation.loadNextPage();
  }, [ids.length, lastIndex]);

  const index = ids.indexOf(saveId);
  useLayoutEffect(() => {
    if (index < 0) return;
    virtualizer.scrollToIndex(index, { align: "auto" });
  }, [index, virtualizer]);

  return (
    <div
      ref={scroller}
      className={styles.strip}
      data-filmstrip=""
      style={{ height: FILMSTRIP_THUMB_HEIGHT + GAP * 2 }}
    >
      <ul
        className={styles.list}
        aria-label="Filmstrip"
        style={{ width: virtualizer.getTotalSize() }}
      >
        {items.map((item) => {
          const id = ids[item.index];
          if (!id) return null;
          return (
            <Thumb
              key={item.key}
              id={id}
              current={id === saveId}
              left={item.start}
              width={item.size - GAP}
            />
          );
        })}
      </ul>
    </div>
  );
}
