import { Button } from "@pond/ui";
import type { DownloadActivity } from "@shared/download-activity";
import type { QueueSourceGate } from "@shared/queue-contracts";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { ReactNode } from "react";
import { UnloadedRoom } from "@/shared/components/unloaded-room";
import { useClientHeight } from "@/shared/hooks/use-client-height";
import { useHeldScrollShare } from "@/shared/hooks/use-held-scroll-share";
import { findScrollParent } from "@/shared/lib/dom";
import { mergeDownloadRows } from "../../../lib/status-feed";
import type { DownloadRow } from "../../../lib/status-feed";
import { DOWNLOAD_ROW_HEIGHT, DownloadTable } from "../table";
import styles from "./styles.module.css";

const PRE_MEASUREMENT_ROW_LIMIT = 50;

export interface DownloadsViewProps {
  rows: Array<DownloadRow>;
  completed: Array<DownloadRow>;
  activities: ReadonlyArray<DownloadActivity>;
  gates: ReadonlyArray<QueueSourceGate>;
  paused: boolean;
  historyLoading: boolean;
  historyError: boolean;
  hasMore: boolean;
  /** Pages of history loaded so far. */
  pages: number;
  /** Rows expected after the loaded ones. */
  remaining: number;
  loadingMore: boolean;
  onLoadMore: () => void;
  onRetryHistory: () => void;
  empty?: ReactNode;
}

/** As tall as the rows still to load, so it stays on screen and keeps loading wherever the scrollbar lands. */
function LoadMoreSentinel({
  height,
  pages,
  loading,
  onLoadMore,
  onScroller,
}: {
  height: number;
  pages: number;
  loading: boolean;
  onLoadMore: () => void;
  onScroller: (scroller: HTMLElement | null) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const load = useRef(onLoadMore);
  useLayoutEffect(() => {
    load.current = onLoadMore;
  }, [onLoadMore]);
  useLayoutEffect(() => {
    onScroller(findScrollParent(ref.current));
  }, [onScroller]);
  useEffect(() => {
    const node = ref.current;
    if (!node || loading || !globalThis.IntersectionObserver) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) load.current();
      },
      { rootMargin: "240px 0px" },
    );
    observer.observe(node);
    return () => observer.disconnect();
    /** A page can land before `loading` ever renders, so each one observes again too. */
  }, [loading, pages]);
  return <UnloadedRoom ref={ref} style={{ height }} />;
}

export function DownloadsView(props: DownloadsViewProps) {
  const rows = mergeDownloadRows(props.rows, props.completed);
  const { ref, height } = useClientHeight();
  const tableMeasured = height > 88;
  const tableRows = tableMeasured
    ? rows
    : rows.slice(0, PRE_MEASUREMENT_ROW_LIMIT);
  const [scroller, setScroller] = useState<HTMLElement | null>(null);
  const getScrollElement = useCallback(() => scroller, [scroller]);
  const loadedEnd = rows.length * DOWNLOAD_ROW_HEIGHT;
  const unloaded = props.hasMore ? props.remaining * DOWNLOAD_ROW_HEIGHT : 0;
  useHeldScrollShare({
    getScrollElement,
    loadedEnd,
    height: loadedEnd + unloaded,
  });
  const extra = props.historyError ? (
    <div className={styles.message} role="alert">
      Couldn&apos;t load download history.
      <Button size="sm" variant="text" onClick={props.onRetryHistory}>
        Try Again
      </Button>
    </div>
  ) : props.hasMore ? (
    <LoadMoreSentinel
      height={unloaded}
      pages={props.pages}
      loading={props.loadingMore}
      onLoadMore={props.onLoadMore}
      onScroller={setScroller}
    />
  ) : props.historyLoading && rows.length === 0 ? (
    <p className={styles.message} role="status">
      Loading download history
    </p>
  ) : null;
  if (rows.length === 0 && !extra) {
    return <div className={styles.content}>{props.empty}</div>;
  }
  return (
    <div className={styles.content}>
      <div ref={ref} className={styles.table}>
        <DownloadTable
          rows={tableRows}
          paused={props.paused}
          activities={props.activities}
          gates={props.gates}
          height={tableMeasured ? height - 40 : undefined}
          extra={extra}
        />
      </div>
    </div>
  );
}
