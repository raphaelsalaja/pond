import { cssVars, Window } from "@pond/ui";
import { Suspense, useEffect, useId, useLayoutEffect, useState } from "react";
import type { ReactNode } from "react";
import { isNoteSave } from "@/features/saves";
import {
  closeSave,
  noteDock,
  useDockedNoteId,
  useNoteDockWidth,
  useOpenSaveId,
} from "@/features/saves/navigation";
import { useSave } from "@/features/saves/pool";
import { lazyWithPreload } from "@/shared/lib/lazy-with-preload";
import styles from "./styles.module.css";

const TextViewer = lazyWithPreload(async () => {
  const module = await import("@/features/saves/viewers");
  return module.TextViewer;
});

export { useNoteDockMemory } from "./memory";

/** Loaded with the Save page, so a Note docked from the viewer moves into a ready pane in the same frame. */
export const preloadDockedNote = TextViewer.preload;

/** The narrowest the pane gets, a comfortable measure for writing. */
export const NOTE_DOCK_MIN_WIDTH = 360;
/** The pane's share of the row until its edge is dragged. */
const DEFAULT_SHARE = 0.4;
/** The widest the pane gets, as a share of the row it sits in. */
const MAX_SHARE = 0.5;

/** The width of the row the pane shares with the Library, kept current as the window resizes. */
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

/**
 * The pane beside the Library that holds the docked Note. It hosts the same
 * `TextViewer` the viewer does, and is absent, not collapsed, while nothing
 * is docked. Its edge resizes it between a writing measure and half the row.
 */
export function NoteDock() {
  const id = useDockedNoteId();
  const save = useSave(id);
  const gone = id !== null && (!save || !isNoteSave(save));

  /** A docked Note that is deleted, or leaves with its Library, takes the pane with it. */
  useEffect(() => {
    if (gone) noteDock.undock(id);
  }, [gone, id]);

  if (!save || gone) return null;
  return (
    <Pane>
      <Suspense fallback={null}>
        <TextViewer key={save.id} save={save} docked />
      </Suspense>
    </Pane>
  );
}

function Pane({ children }: { children: ReactNode }) {
  const paneId = useId();
  const [pane, setPane] = useState<HTMLElement | null>(null);
  const stored = useNoteDockWidth();
  const row = useRowWidth(pane);
  const max = Math.max(NOTE_DOCK_MIN_WIDTH, Math.floor(row * MAX_SHARE));
  const clamp = (width: number) =>
    Math.round(Math.min(max, Math.max(NOTE_DOCK_MIN_WIDTH, width)));
  const width = clamp(stored ?? row * DEFAULT_SHARE);

  return (
    <aside
      ref={setPane}
      id={paneId}
      className={styles.dock}
      aria-label="Docked Note"
      tabIndex={-1}
      data-note-dock=""
      style={
        stored === null
          ? undefined
          : cssVars({ "--note-dock-track": `${stored}px` })
      }
    >
      <Window.Handle
        edge="right"
        controls={paneId}
        track="--note-dock-track"
        className={styles.handle}
        minWidth={NOTE_DOCK_MIN_WIDTH}
        maxWidth={max}
        width={width}
        resizeLabel="Resize Note"
        onResize={(next) => noteDock.setWidth(next)}
      />
      <div className={styles.body}>{children}</div>
    </aside>
  );
}

/**
 * The Save the viewer shows. The docked Note keeps its one editing session in
 * the pane, so a link or history entry that opens it in the viewer focuses
 * the pane instead. The split hides the pane, so there it opens like any Save.
 */
export function useViewerSaveId(split = false): string | null {
  const open = useOpenSaveId();
  const docked = useDockedNoteId();
  const toDock = !split && open !== null && open === docked;
  useEffect(() => {
    if (!toDock) return;
    closeSave({ replace: true });
    noteDock.focus();
  }, [toDock]);
  return toDock ? null : open;
}
