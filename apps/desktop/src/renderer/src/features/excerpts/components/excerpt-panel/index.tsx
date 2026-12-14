import { Button } from "@pond/ui";
import type { ExcerptView } from "@shared/excerpt-contracts";
import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { formatDate } from "@/shared/lib/format";
import {
  copyExcerptLink,
  copyExcerptMarkdown,
  deleteExcerptWithUndo,
  updateExcerptFromSource,
} from "../../lib/actions";
import { excerptPlace } from "../../lib/excerpt-text";
import { openExcerptSource } from "../../lib/open";
import { canOpenSource, excerptStateDescription } from "../../lib/state-copy";
import { ExcerptComments } from "../excerpt-comments";
import { ExcerptSnapshot } from "../excerpt-snapshot";
import { ExcerptStateBadge } from "../excerpt-state";
import styles from "./styles.module.css";

/** The longest phrase a comment pins to; a longer selection is a comment on the whole passage. */
const PIN_CHARS = 500;

/** The phrase selected inside `container`, if the selection is all inside it. */
function selectedPhrase(container: HTMLElement): string | null {
  const selection = window.getSelection();
  if (!selection || selection.isCollapsed) return null;
  const { anchorNode, focusNode } = selection;
  if (!anchorNode || !focusNode) return null;
  if (!container.contains(anchorNode) || !container.contains(focusNode)) {
    return null;
  }
  const phrase = selection.toString().replaceAll(/\s+/g, " ").trim();
  return phrase && phrase.length <= PIN_CHARS ? phrase : null;
}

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
  const heading = excerptPlace(excerpt);
  const description = excerptStateDescription(state);
  const [phrase, setPhrase] = useState<string | null>(null);
  const snapshot = useRef<HTMLDivElement>(null);
  useEffect(() => {
    /** Selecting with the pointer or the keyboard both pick the phrase. */
    const pick = () => {
      const container = snapshot.current;
      const picked = container ? selectedPhrase(container) : null;
      if (picked) setPhrase(picked);
    };
    document.addEventListener("selectionchange", pick);
    return () => document.removeEventListener("selectionchange", pick);
  }, []);
  return (
    <div className={styles.root}>
      <header className={styles.header}>
        <div className={styles.source}>
          <span className={styles.title}>{view.sourceTitle || "Untitled"}</span>
          {heading ? <span className={styles.heading}>{heading}</span> : null}
        </div>
        <ExcerptStateBadge state={state} />
      </header>
      <div ref={snapshot}>
        <ExcerptSnapshot excerpt={excerpt} className={styles.snapshot} />
      </div>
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
      <ExcerptComments
        view={view}
        phrase={phrase}
        onPhraseUsed={() => setPhrase(null)}
      />
    </div>
  );
}
