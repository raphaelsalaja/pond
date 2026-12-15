import {
  IconArchiveDownload,
  IconBroom,
  IconCircleCheck,
  IconLink2,
  IconMediaPause,
  IconMediaPlay,
} from "@pond/icons";
import { sourceLabel } from "@pond/schema/sources";
import { Button, Keyboard, Tooltip } from "@pond/ui";
import type { QueueSourceGate } from "@shared/queue-contracts";
import { useInfiniteQuery, useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { DownloadsCompletedHidden } from "@/features/downloads/components/empty";
import { DownloadsIntro } from "@/features/downloads/components/intro";
import {
  canTrashDownload,
  clearUnfinishedDownloads,
} from "@/features/downloads/components/lib/actions";
import { useLiveDownloadHydration } from "@/features/downloads/hooks/use-live-download-hydration";
import { usePipelinePause } from "@/features/downloads/hooks/use-pipeline-pause";
import {
  downloadFiltersActive,
  downloadRowSource,
  HistoryPageSchema,
  historyToDownloadRow,
  matchesDownloadFilters,
  projectLiveDownloads,
  STATUS_FILTER_OPTIONS,
  showsCompletedDownloads,
} from "@/features/downloads/lib/status-feed";
import type {
  HistoryCursor,
  StatusFilter,
} from "@/features/downloads/lib/status-feed";
import { downloadDialog } from "@/features/downloads/state/download-dialog";
import {
  downloadsFilters,
  useDownloadsFilters,
} from "@/features/downloads/state/downloads-filters";
import { downloadsSelection } from "@/features/downloads/state/downloads-selection";
import { useCommandContext } from "@/features/library";
import { useSaves } from "@/features/saves/pool";
import { MatchesEmpty } from "@/shared/components/matches-empty";
import { SearchChrome } from "@/shared/components/search-chrome";
import {
  TableFilterBar,
  TableFilterChip,
  TableFilterToggle,
} from "@/shared/components/table-filters";
import { uniqueFilterOptions } from "@/shared/components/table-filters/chip-label";
import { shortcutGlyphs } from "@/shared/lib/shortcuts";
import { useDownloadActivity } from "../../hooks/use-download-activity";
import { useSourceGates } from "../../hooks/use-source-gates";
import { transferActive, transferToDownloadRow } from "../../lib/transfer-rows";
import { buildDownloadMenuItems } from "./context-menu";
import { DownloadOptionsMenu } from "./options";
import { DownloadSelectionBar } from "./selection-bar";
import { TRANSFER_JOBS_KEY } from "./transfer-menu";
import { DownloadsView } from "./view";
import styles from "./styles.module.css";

const initialHistoryCursor: HistoryCursor = null;
const FIRST_PAGE_ROWS = 50;
/** The scrollbar can jump anywhere in the history, so the rest loads in larger steps. */
const NEXT_PAGE_ROWS = 500;
const NO_GATES: ReadonlyArray<QueueSourceGate> = [];

export function DownloadsPage() {
  const saves = useSaves();
  useLiveDownloadHydration();
  const filters = useDownloadsFilters();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activity = useDownloadActivity();
  const live = useMemo(() => projectLiveDownloads(saves), [saves]);
  const gates = useSourceGates(live.some((row) => row.status === "parked"));
  const history = useInfiniteQuery({
    queryKey: ["downloads.history", filters.q],
    initialPageParam: initialHistoryCursor,
    queryFn: async ({ pageParam }) =>
      HistoryPageSchema.parse(
        await window.pond.query("downloads.history", {
          limit: pageParam ? NEXT_PAGE_ROWS : FIRST_PAGE_ROWS,
          cursor: pageParam,
          q: filters.q,
        }),
      ),
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: 5000,
  });
  const transferJobs = useQuery({
    queryKey: TRANSFER_JOBS_KEY,
    queryFn: () => window.pond.query("transferJobs.list", {}),
    refetchInterval: (query) =>
      query.state.data?.some(transferActive) ? 1000 : 5000,
  });
  const transfers = useMemo(
    () => (transferJobs.data ?? []).map(transferToDownloadRow),
    [transferJobs.data],
  );
  const completed = useMemo(() => {
    const seen = new Set(live.map((row) => row.saveId));
    return (history.data?.pages ?? [])
      .flatMap((page) => page.rows)
      .flatMap((row) => {
        if (row.source === "local") return [];
        if (seen.has(row.saveId)) return [];
        seen.add(row.saveId);
        return [historyToDownloadRow(row)];
      });
  }, [history.data, live]);
  const statuslessFilters = useMemo(
    () => ({ ...filters, statuses: new Set<StatusFilter>() }),
    [filters],
  );
  const scopedLive = useMemo(
    () =>
      [...transfers.filter((row) => row.live), ...live].filter((row) =>
        matchesDownloadFilters(row, statuslessFilters),
      ),
    [transfers, live, statuslessFilters],
  );
  const scopedCompleted = useMemo(
    () =>
      [...transfers.filter((row) => !row.live), ...completed].filter((row) =>
        matchesDownloadFilters(row, statuslessFilters),
      ),
    [transfers, completed, statuslessFilters],
  );
  const rows = useMemo(
    () => scopedLive.filter((row) => matchesDownloadFilters(row, filters)),
    [scopedLive, filters],
  );
  const visibleCompleted = useMemo(
    () => scopedCompleted.filter((row) => matchesDownloadFilters(row, filters)),
    [scopedCompleted, filters],
  );
  /** Filters run on loaded rows, so the share they keep stands in for the rows still to load. */
  const remaining = useMemo(() => {
    const pages = history.data?.pages ?? [];
    const loaded = new Set(
      pages.flatMap((page) => page.rows.map((row) => row.saveId)),
    ).size;
    const shown = visibleCompleted.filter((row) => !row.transfer).length;
    const unloaded = Math.max(0, (pages.at(-1)?.total ?? 0) - loaded);
    return loaded > 0 ? Math.round((unloaded * shown) / loaded) : 0;
  }, [history.data, visibleCompleted]);
  const sourceOptions = useMemo(
    () =>
      uniqueFilterOptions(
        [...live, ...completed].map((row) => {
          const id = downloadRowSource(row);
          return { id, label: sourceLabel(id) };
        }),
      ),
    [live, completed],
  );
  useEffect(() => {
    const available = new Map(
      [...rows, ...visibleCompleted].map((row) => [row.id, row]),
    );
    downloadsSelection.set(
      downloadsSelection.snapshot().flatMap((row) => {
        const current = available.get(row.id);
        return current ? [current] : [];
      }),
    );
  }, [rows, visibleCompleted]);
  useEffect(() => () => downloadsSelection.clear(), []);
  const selectedCount = downloadsSelection.useSize();
  useCommandContext(
    "Selected Downloads",
    selectedCount > 0
      ? () => buildDownloadMenuItems(downloadsSelection.snapshot())
      : null,
  );

  const pause = usePipelinePause();
  const paused = pause.paused;
  const tableFiltersActive = downloadFiltersActive(filters);
  const filtering = filters.q.trim() !== "" || tableFiltersActive;
  const showCompleted = showsCompletedDownloads(filters);
  const nothingVisible =
    rows.length === 0 && visibleCompleted.length === 0 && !history.isPending;
  const showPlaceEmpty =
    live.length === 0 &&
    completed.length === 0 &&
    transfers.length === 0 &&
    !filtering;
  const showCompletedHidden =
    nothingVisible &&
    !showPlaceEmpty &&
    !showCompleted &&
    scopedCompleted.some((row) => row.status === "complete");
  const showMatchesEmpty =
    nothingVisible && !showPlaceEmpty && !showCompletedHidden;

  const clearUnfinished = useMutation({ mutationFn: clearUnfinishedDownloads });

  if (
    showPlaceEmpty &&
    !history.isPending &&
    !history.isError &&
    transferJobs.isSuccess
  ) {
    return <DownloadsIntro />;
  }

  const toolbar = (
    <SearchChrome.Root
      actions={
        <>
          <Tooltip
            label="Download Video or Audio"
            shortcut={
              <Keyboard.Cluster keys={shortcutGlyphs("library.download")} />
            }
            side="bottom"
          >
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Download Video or Audio"
              onClick={() => downloadDialog.open()}
            >
              <IconArchiveDownload />
            </Button>
          </Tooltip>
          <DownloadOptionsMenu />
          <TableFilterToggle
            open={filtersOpen}
            active={tableFiltersActive}
            controlsId="downloads-filter-toolbar"
            onToggle={() => setFiltersOpen((open) => !open)}
          />
          <Tooltip
            label={
              <>
                Move every unfinished download to Trash.
                <br />
                Finished saves stay in the Library.
              </>
            }
            side="bottom"
          >
            <Button
              icon
              size="sm"
              variant="ghost"
              aria-label="Clear Unfinished"
              disabled={
                !live.some(canTrashDownload) || clearUnfinished.isPending
              }
              loading={clearUnfinished.isPending}
              onClick={() => clearUnfinished.mutate()}
            >
              <IconBroom />
            </Button>
          </Tooltip>
          <Tooltip
            label={
              paused
                ? "Resume background downloads"
                : "Pause background downloads. Links you add still start."
            }
            side="bottom"
          >
            <Button
              icon
              size="sm"
              variant="ghost"
              disabled={!pause.ready || pause.pending}
              loading={pause.pending}
              onClick={pause.toggle}
              aria-label={paused ? "Resume Queue" : "Pause Queue"}
            >
              {paused ? <IconMediaPlay /> : <IconMediaPause />}
            </Button>
          </Tooltip>
        </>
      }
      below={
        <TableFilterBar
          open={filtersOpen}
          id="downloads-filter-toolbar"
          label="Download Filters"
        >
          <TableFilterChip
            name="Status"
            icon={<IconCircleCheck />}
            options={STATUS_FILTER_OPTIONS}
            selected={filters.statuses}
            onChange={(statuses) => downloadsFilters.setStatuses(statuses)}
          />
          <TableFilterChip
            name="Source"
            icon={<IconLink2 />}
            options={sourceOptions}
            selected={filters.sources}
            onChange={(sources) => downloadsFilters.setSources(sources)}
          />
        </TableFilterBar>
      }
    >
      <SearchChrome.Field
        value={filters.q}
        onChange={(e) => downloadsFilters.setQ(e.target.value)}
        aria-label="Search Downloads"
        data-downloads-search=""
      />
    </SearchChrome.Root>
  );
  return (
    <div className={styles.page}>
      {toolbar}
      {activity.isError ? (
        <p className={styles["activity-error"]} role="status">
          Live activity is unavailable.{" "}
          <Button
            type="button"
            size="xs"
            variant="text"
            onClick={() => void activity.refetch()}
          >
            Try Again
          </Button>
        </p>
      ) : null}
      <DownloadsView
        rows={rows}
        completed={visibleCompleted}
        activities={activity.data ?? []}
        gates={gates.data ?? NO_GATES}
        paused={paused}
        historyLoading={showCompleted && history.isPending}
        historyError={showCompleted && history.isError}
        hasMore={showCompleted && history.hasNextPage}
        pages={history.data?.pages.length ?? 0}
        remaining={remaining}
        loadingMore={history.isFetchingNextPage}
        onLoadMore={() => void history.fetchNextPage()}
        onRetryHistory={() => void history.refetch()}
        empty={
          showPlaceEmpty ? null : showCompletedHidden ? (
            <div className={styles.empty}>
              <DownloadsCompletedHidden
                onShowCompleted={() =>
                  downloadsFilters.setStatuses(
                    new Set([...filters.statuses, "complete"]),
                  )
                }
              />
            </div>
          ) : showMatchesEmpty ? (
            <div className={styles.empty}>
              <MatchesEmpty
                query={filters.q}
                filtered={tableFiltersActive}
                onReset={() => downloadsFilters.reset()}
              />
            </div>
          ) : null
        }
      />
      <DownloadSelectionBar />
    </div>
  );
}
