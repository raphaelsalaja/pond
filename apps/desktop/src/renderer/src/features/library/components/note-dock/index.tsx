import { useEffect } from "react";
import { isNoteSave } from "@/features/saves";
import {
  closeSave,
  noteDock,
  useDockedNoteId,
  useOpenSaveId,
} from "@/features/saves/navigation";
import { useSave } from "@/features/saves/pool";
import { TextViewer } from "@/features/saves/viewers";
import styles from "./styles.module.css";

/**
 * The pane beside the Library that holds the docked Note. It hosts the same
 * `TextViewer` the viewer does, and is absent, not collapsed, while nothing
 * is docked.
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
    <aside
      className={styles.dock}
      aria-label="Docked Note"
      tabIndex={-1}
      data-note-dock=""
    >
      <TextViewer key={save.id} save={save} docked />
    </aside>
  );
}

/**
 * The Save the viewer shows. The docked Note keeps its one editing session in
 * the pane, so a link or history entry that opens it in the viewer focuses
 * the pane instead.
 */
export function useViewerSaveId(): string | null {
  const open = useOpenSaveId();
  const docked = useDockedNoteId();
  const toDock = open !== null && open === docked;
  useEffect(() => {
    if (!toDock) return;
    closeSave({ replace: true });
    noteDock.focus();
  }, [toDock]);
  return toDock ? null : open;
}
