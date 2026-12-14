import { IconCircleWarning } from "@pond/icons";
import { NodeResizer } from "@xyflow/react";
import type { NodeProps } from "@xyflow/react";
import {
  ExcerptSnapshot,
  ExcerptStateBadge,
  excerptPlace,
  openExcerpt,
} from "@/features/excerpts";
import type { ExcerptNode } from "../../lib/document";
import { MIN_SIZE } from "../../lib/transform";
import { useBoard } from "../board/context";
import { Handles } from "../handles";
import { useBoardExcerpt } from "./context";
import styles from "./styles.module.css";

/**
 * An Excerpt on a board: its snapshot as it was kept, where it came from,
 * and how its source stands. Double-click opens the passage in its source.
 */
export function ExcerptItem({
  data,
  selected,
  draggable,
}: NodeProps<ExcerptNode>) {
  const board = useBoard();
  const { view, ready } = useBoardExcerpt(data.excerptId);
  const missing = !view && ready;
  const comments = view?.excerpt.comments.length ?? 0;
  const place = view ? excerptPlace(view.excerpt) : null;

  return (
    <div className={styles.bounds}>
      <NodeResizer
        isVisible={selected && draggable && !data.rotation}
        minWidth={MIN_SIZE.excerpt.width}
        minHeight={MIN_SIZE.excerpt.height}
        onResizeStart={board.record}
      />
      <Handles />
      <article
        className={styles.card}
        data-selected={selected || undefined}
        data-missing={missing || undefined}
        aria-label={
          view ? `Excerpt from ${view.sourceTitle || "Untitled"}` : "Excerpt"
        }
        style={
          data.rotation
            ? { transform: `rotate(${data.rotation}deg)` }
            : undefined
        }
        onDoubleClick={() => {
          if (view) void openExcerpt(view.excerpt.id);
        }}
      >
        <div className={styles.body}>
          {view ? (
            <ExcerptSnapshot
              excerpt={view.excerpt}
              className={styles.snapshot}
            />
          ) : missing ? (
            <span className={styles.status}>
              <IconCircleWarning size={18} />
              Excerpt deleted
            </span>
          ) : null}
        </div>
        <footer className={styles.caption}>
          <span className={styles.title}>
            {missing ? "Missing Excerpt" : view?.sourceTitle || "Untitled"}
          </span>
          {place ? <span className={styles.meta}>{place}</span> : null}
          {comments > 0 ? (
            <span className={styles.meta}>
              {comments === 1 ? "1 Comment" : `${comments} Comments`}
            </span>
          ) : null}
          {view ? <ExcerptStateBadge state={view.state} /> : null}
        </footer>
      </article>
    </div>
  );
}
