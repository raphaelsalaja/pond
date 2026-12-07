import { IconNotepad } from "@pond/icons";
import { useNoteRowDate } from "@/features/saves/components/card/context";
import { Card } from "@/features/saves/components/card/parts";
import type { SaveCardViewProps } from "@/features/saves/components/card/views/types";
import { noteEditedAt, noteFirstLine } from "@/features/saves/lib/note-row";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { formatDate } from "@/shared/lib/format";
import styles from "./styles.module.css";

/** One Note in the reading list: its title, the first line of its text, and the date the sort reads. */
export function NoteCard({ model }: SaveCardViewProps) {
  const save = model.save;
  const created = useNoteRowDate() === "created";
  const firstLine = noteFirstLine(save.description, save.title);
  const date = created ? save.createdAt : noteEditedAt(save);
  return (
    <Card.Media className={styles.row}>
      <span className={styles.icon} aria-hidden="true">
        <IconNotepad />
      </span>
      <span className={styles.text}>
        <span className={styles.title}>{displayTitleForSave(save)}</span>
        <span className={styles.line}>{firstLine || "No text"}</span>
      </span>
      <time className={styles.date} dateTime={new Date(date).toISOString()}>
        {formatDate(date)}
      </time>
    </Card.Media>
  );
}
