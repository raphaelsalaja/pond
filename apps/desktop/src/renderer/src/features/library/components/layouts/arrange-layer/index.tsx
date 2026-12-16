import { useEffect, useMemo, useRef, useState } from "react";
import type { GridLayout } from "@/features/library/components/layouts/grid";
import {
  insertionAt,
  staysPut,
} from "@/features/library/components/layouts/insertion";
import type { Insertion } from "@/features/library/components/layouts/insertion";
import type { CardLayoutItem } from "@/features/library/components/layouts/packing";
import { useLibrarySaveGap } from "@/features/library/components/layouts/save-gap";
import {
  moveSaves,
  useArrangeableFolder,
} from "@/features/library/state/folder-sort";
import { SAVE_DRAG_TYPE, useSaveDragSession } from "@/features/saves";
import type { SaveDragSession } from "@/features/saves";
import { usePrefs } from "@/shared/state/prefs";
import styles from "./styles.module.css";

interface ArrangeLayerProps {
  layout: GridLayout;
  /** The cards Saves can be dropped between, so never the Pinned or Related ones. */
  items: ReadonlyArray<CardLayoutItem>;
  complete: boolean;
}

/** Shows where dragged Saves would land in a Folder's Custom Order, and puts them there. */
export function ArrangeLayer(props: ArrangeLayerProps) {
  const session = useSaveDragSession();
  return session ? <SessionLayer {...props} session={session} /> : null;
}

function SessionLayer(props: ArrangeLayerProps & { session: SaveDragSession }) {
  const folderId = useArrangeableFolder();
  return folderId ? <FolderLayer {...props} folderId={folderId} /> : null;
}

function FolderLayer({
  layout,
  items,
  complete,
  folderId,
  session,
}: ArrangeLayerProps & { folderId: string; session: SaveDragSession }) {
  const ref = useRef<HTMLDivElement>(null);
  const gap = useLibrarySaveGap();
  const [folderViews] = usePrefs("folderViews");
  const pinnedIds = folderViews[folderId]?.pinnedIds;
  const moving = useMemo(() => {
    const pinned = new Set(pinnedIds);
    return new Set(session.ids.filter((id) => !pinned.has(id)));
  }, [pinnedIds, session.ids]);
  const [insertion, setInsertion] = useState<Insertion | null>(null);
  /** What the last `dragover` showed. A drop goes there, since by then the grid has already claimed the event. */
  const shown = useRef<Insertion | null>(null);

  useEffect(() => {
    const find = (event: DragEvent): Insertion | null => {
      const anchor = ref.current;
      const grid = anchor?.closest("[data-library-grid]");
      if (
        !anchor ||
        !grid ||
        moving.size === 0 ||
        event.defaultPrevented ||
        /** Shift opens the file ring, and a drag started with Option carries files instead. */
        event.shiftKey ||
        !event.dataTransfer?.types.includes(SAVE_DRAG_TYPE) ||
        !event.composedPath().includes(grid)
      ) {
        return null;
      }
      const rect = anchor.getBoundingClientRect();
      const next = insertionAt({
        items,
        layout,
        gap,
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
        complete,
      });
      return next && staysPut(items, moving, next.index) ? null : next;
    };
    const show = (next: Insertion | null) => {
      shown.current = next;
      setInsertion((current) =>
        current?.target.id === next?.target.id &&
        current?.target.place === next?.target.place &&
        current?.line.top === next?.line.top &&
        current?.line.left === next?.line.left
          ? current
          : next,
      );
    };
    /** Native drags report no `relatedTarget`, so enters and leaves are counted to notice one that left the window. */
    let depth = 1;
    const enter = () => {
      depth += 1;
    };
    const over = (event: DragEvent) => {
      depth = 1;
      const next = find(event);
      if (next && event.dataTransfer) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
      }
      show(next);
    };
    const leave = () => {
      depth -= 1;
      if (depth <= 0) show(null);
    };
    const drop = (event: DragEvent) => {
      const target = shown.current?.target;
      if (!target) return;
      event.preventDefault();
      show(null);
      void moveSaves(folderId, [...moving], target);
    };
    /** After React's handlers, so a subfolder card under the pointer keeps the drop. */
    document.addEventListener("dragenter", enter);
    document.addEventListener("dragover", over);
    document.addEventListener("dragleave", leave);
    document.addEventListener("drop", drop);
    return () => {
      document.removeEventListener("dragenter", enter);
      document.removeEventListener("dragover", over);
      document.removeEventListener("dragleave", leave);
      document.removeEventListener("drop", drop);
    };
  }, [complete, folderId, gap, items, layout, moving]);

  return (
    <div ref={ref} className={styles.anchor} aria-hidden="true">
      {insertion ? (
        <div
          className={styles.line}
          data-insertion-line={`${insertion.target.place} ${insertion.target.id}`}
          style={insertion.line}
        />
      ) : null}
    </div>
  );
}
