import { Button, Empty } from "@pond/ui";
import { useEffect } from "react";
import { isNoteSave } from "@/features/saves";
import { useSave } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import {
  noteDock,
  TextViewer,
  useDockedNoteId,
} from "@/features/saves/viewers";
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
    <aside className={styles.dock} aria-label="Docked Note" data-note-dock="">
      <TextViewer key={save.id} save={save} docked />
    </aside>
  );
}

/** The viewer's Note. A docked Note keeps its one editing session in the pane, so the viewer points there instead of opening a second. */
export function NoteViewer({ save }: { save: Save }) {
  const docked = useDockedNoteId() === save.id;
  if (!docked) return <TextViewer key={save.id} save={save} />;
  return (
    <Empty.Root role="status" className={styles.elsewhere}>
      <Empty.Title>Docked Beside Library</Empty.Title>
      <Empty.Description>
        This Note is open in the pane beside the Library.
      </Empty.Description>
      <Empty.Action>
        <Button
          size="sm"
          variant="secondary"
          onClick={() => noteDock.undock(save.id)}
        >
          Open Here
        </Button>
      </Empty.Action>
    </Empty.Root>
  );
}
