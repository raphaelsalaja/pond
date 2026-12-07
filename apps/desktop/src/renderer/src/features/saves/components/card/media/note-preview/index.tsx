import type { ComponentProps } from "react";
import { MarkdownPreview } from "@/shared/components/markdown-preview";
import { relativeTimeFromMs } from "@/shared/lib/relative-time";
import styles from "./styles.module.css";

/** A Note or Markdown Save drawn as a small page: its title, when it was made, then its text fading out. */
export function NotePreview({
  title,
  markdown,
  savedAt,
  renderLinkBlock,
}: {
  title: string;
  markdown: string;
  savedAt?: number;
  renderLinkBlock?: ComponentProps<typeof MarkdownPreview>["renderLinkBlock"];
}) {
  return (
    <div className={styles.note} aria-hidden>
      <div className={styles.page}>
        <div className={styles.head}>
          <p className={styles.title}>{title || "Untitled"}</p>
          {savedAt === undefined ? null : (
            <p className={styles.meta}>Created {relativeTimeFromMs(savedAt)}</p>
          )}
        </div>
        {markdown.trim() ? (
          <MarkdownPreview
            className={styles.body}
            markdown={markdown}
            maxBlocks={14}
            renderLinkBlock={renderLinkBlock}
          />
        ) : null}
      </div>
    </div>
  );
}
