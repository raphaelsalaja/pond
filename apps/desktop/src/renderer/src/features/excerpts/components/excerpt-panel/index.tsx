import { Button } from "@pond/ui";
import type { ExcerptView } from "@shared/excerpt-contracts";
import type { ReactNode } from "react";
import { formatDate } from "@/shared/lib/format";
import {
  copyExcerptLink,
  copyExcerptMarkdown,
  deleteExcerptWithUndo,
  updateExcerptFromSource,
} from "../../lib/actions";
import { openExcerptSource } from "../../lib/open";
import { canOpenSource, excerptStateDescription } from "../../lib/state-copy";
import { ExcerptSnapshot } from "../excerpt-snapshot";
import { ExcerptStateBadge } from "../excerpt-state";
import styles from "./styles.module.css";

/**
 * One Excerpt in full: where it came from, its snapshot as it was kept, how
 * its source stands now, and what can be done with it. `extra` holds
 * actions a kind or a surface adds, such as Update From Source.
 */
export function ExcerptPanel({
  view,
  extra,
  onDone,
}: {
  view: ExcerptView;
  extra?: ReactNode;
  onDone?: () => void;
}) {
  const { excerpt, state } = view;
  const heading = excerpt.kind === "text" ? excerpt.selector.heading : null;
  const description = excerptStateDescription(state);
  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.source}>
          <span className={styles.title}>{view.sourceTitle || "Untitled"}</span>
          {heading ? <span className={styles.heading}>{heading}</span> : null}
        </div>
        <ExcerptStateBadge state={state} />
      </header>
      <ExcerptSnapshot excerpt={excerpt} className={styles.snapshot} />
      {description ? <p className={styles.note}>{description}</p> : null}
      <p className={styles.meta}>Kept {formatDate(excerpt.capturedAt)}</p>
      <div className={styles.actions}>
        <Button
          size="sm"
          variant="secondary"
          disabled={!canOpenSource(state)}
          onClick={() => {
            openExcerptSource(view);
            onDone?.();
          }}
        >
          Open in Source
        </Button>
        {state === "changed" ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => void updateExcerptFromSource(view)}
          >
            Update From Source
          </Button>
        ) : null}
        {extra}
        <Button
          size="sm"
          variant="ghost"
          onClick={() => copyExcerptMarkdown(view)}
        >
          Copy Markdown
        </Button>
        <Button size="sm" variant="ghost" onClick={() => copyExcerptLink(view)}>
          Copy Link
        </Button>
        <Button
          size="sm"
          variant="destructive"
          onClick={() => {
            onDone?.();
            void deleteExcerptWithUndo(view);
          }}
        >
          Delete
        </Button>
      </div>
    </div>
  );
}
