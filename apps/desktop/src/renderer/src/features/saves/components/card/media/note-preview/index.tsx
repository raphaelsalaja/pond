import { MarkdownPreview } from "@/shared/components/markdown-preview";
import styles from "./styles.module.css";

/** A Note or Markdown Save drawn as a small document: its title, a rule, then its formatted text. */
export function NotePreview({
  title,
  markdown,
}: {
  title: string;
  markdown: string;
}) {
  return (
    <div className={styles.note} aria-hidden>
      <p className={styles.title}>{title}</p>
      {markdown.trim() ? (
        <MarkdownPreview
          className={styles.body}
          markdown={markdown}
          maxBlocks={14}
        />
      ) : null}
    </div>
  );
}
