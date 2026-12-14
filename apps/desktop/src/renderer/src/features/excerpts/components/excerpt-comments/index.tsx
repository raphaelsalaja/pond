import { Button, Input } from "@pond/ui";
import type { ExcerptComment, ExcerptView } from "@shared/excerpt-contracts";
import { useState } from "react";
import type { KeyboardEvent } from "react";
import { formatDate } from "@/shared/lib/format";
import {
  addExcerptComment,
  deleteExcerptComment,
  editExcerptComment,
} from "../../lib/actions";
import styles from "./styles.module.css";

/** Cmd or Ctrl and Return sends what's written. */
function submitsOn(event: KeyboardEvent, submit: () => void): void {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    submit();
  }
}

function CommentRow({
  view,
  comment,
}: {
  view: ExcerptView;
  comment: ExcerptComment;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = () => {
    const text = draft?.trim() ?? "";
    if (!text || busy) return;
    setBusy(true);
    void editExcerptComment(view, comment.id, text).then((kept) => {
      setBusy(false);
      if (kept) setDraft(null);
    });
  };
  return (
    <li className={styles.comment}>
      {comment.quote ? (
        <blockquote className={styles.pin}>“{comment.quote.exact}”</blockquote>
      ) : null}
      {draft === null ? (
        <p className={styles.text}>{comment.text}</p>
      ) : (
        <Input.Root size="sm">
          <Input.Textarea
            aria-label="Comment"
            sizing="content"
            rows={2}
            value={draft}
            onValueChange={setDraft}
            onKeyDown={(event) => submitsOn(event, save)}
            disabled={busy}
            autoFocus
          />
        </Input.Root>
      )}
      <div className={styles.meta}>
        <span>{formatDate(comment.at)}</span>
        {draft === null ? (
          <>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Edit Comment"
              onClick={() => setDraft(comment.text)}
            >
              Edit
            </Button>
            <Button
              size="sm"
              variant="ghost"
              aria-label="Delete Comment"
              onClick={() => void deleteExcerptComment(view, comment.id)}
            >
              Delete
            </Button>
          </>
        ) : (
          <>
            <Button
              size="sm"
              variant="ghost"
              disabled={busy}
              onClick={() => setDraft(null)}
            >
              Cancel
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy || !draft.trim()}
              onClick={save}
            >
              Save
            </Button>
          </>
        )}
      </div>
    </li>
  );
}

/**
 * The person's own notes on a kept passage. A comment written while a phrase
 * of the snapshot is selected is pinned to that phrase; the passage itself
 * never changes.
 */
export function ExcerptComments({
  view,
  phrase,
  onPhraseUsed,
}: {
  view: ExcerptView;
  /** The phrase selected in the snapshot, if any. */
  phrase: string | null;
  onPhraseUsed: () => void;
}) {
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const { comments } = view.excerpt;
  const send = () => {
    const text = draft.trim();
    if (!text || busy) return;
    setBusy(true);
    void addExcerptComment(view, text, phrase).then((kept) => {
      setBusy(false);
      if (!kept) return;
      setDraft("");
      onPhraseUsed();
    });
  };
  return (
    <section className={styles.root} aria-label="Comments">
      {comments.length > 0 ? (
        <ul className={styles.list}>
          {comments.map((comment) => (
            <CommentRow key={comment.id} view={view} comment={comment} />
          ))}
        </ul>
      ) : null}
      <div className={styles.composer}>
        {phrase ? (
          <div className={styles.pinned}>
            <span className={styles["pinned-text"]}>On “{phrase}”</span>
            <Button size="sm" variant="ghost" onClick={onPhraseUsed}>
              Unpin
            </Button>
          </div>
        ) : null}
        <Input.Root size="sm">
          <Input.Textarea
            aria-label="Add a comment"
            placeholder={phrase ? "Comment on this phrase" : "Add a comment"}
            sizing="content"
            rows={2}
            value={draft}
            onValueChange={setDraft}
            onKeyDown={(event) => submitsOn(event, send)}
            disabled={busy}
          />
        </Input.Root>
        <div className={styles.send}>
          <Button
            size="sm"
            variant="secondary"
            disabled={busy || !draft.trim()}
            onClick={send}
          >
            Comment
          </Button>
        </div>
      </div>
    </section>
  );
}
