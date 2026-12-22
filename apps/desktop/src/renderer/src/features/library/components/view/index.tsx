import { Button } from "@pond/ui";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FolderEmpty,
  InboxEmpty,
  LibraryEmpty,
  LibraryLoading,
  LibrarySectionEmpty,
  TrashEmpty,
  UncategorizedEmpty,
} from "@/features/library/components/empty";
import { libraryEmptyKind } from "@/features/library/components/empty/kind";
import { FolderBrowser } from "@/features/library/components/folder-browser";
import { HoverPreview } from "@/features/library/components/hover-preview";
import { LibraryGrid } from "@/features/library/components/layouts/grid";
import { LayoutSwitcher } from "@/features/library/components/layouts/switcher";
import { useFolderDownloading } from "@/features/library/hooks/use-folder-downloading";
import { useGridHotkeys } from "@/features/library/hooks/use-grid-hotkeys";
import { useLibraryState } from "@/features/library/hooks/use-library-state";
import { useRectangleSelection } from "@/features/library/hooks/use-rectangle-selection";
import { splitPinned } from "@/features/library/lib/pinned-sections";
import { saveFolderPresentation } from "@/features/library/state/folder-presentation";
import { useFolders } from "@/features/library/state/folders";
import { useLibraryNav } from "@/features/library/state/library-chrome";
import { resetFilters } from "@/features/library/state/view-store";
import {
  createSelectionReconciler,
  isLibraryBackgroundTarget,
  libraryViewContext,
  SaveCollectionContextMenu,
  useCardActions,
} from "@/features/saves";
import { resultNavigation } from "@/features/saves/navigation";
import { useSavePaging } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import { MatchesEmpty } from "@/shared/components/matches-empty";
import { SelectionMarquee } from "@/shared/components/selection-marquee";
import type { LibraryNav } from "@/shared/lib/library-nav";
import { usePrefs } from "@/shared/state/prefs";
import { buildEmptyGalleryMenu } from "./empty-gallery-menu";
import { importFolderFor } from "./import-folder";
import styles from "./styles.module.css";

/** Scrolling takes the default page; a jump past the loaded Saves takes the largest one the query allows. */
const JUMP_PAGE_SIZE = 500;

const NO_SAVES: ReadonlyArray<Save> = [];

const ALL: LibraryNav = { kind: "all" };

function LibraryEmptyState({
  mode,
  navKind,
  folderId,
  hasActiveSearch,
  hasActiveFilter,
  searchText,
  libraryTotal,
  downloading,
}: {
  mode: ReturnType<typeof useLibraryState>["mode"];
  navKind: LibraryNav["kind"];
  folderId: string | undefined;
  hasActiveSearch: boolean;
  hasActiveFilter: boolean;
  searchText: string;
  libraryTotal: number;
  downloading: number;
}) {
  const kind = libraryEmptyKind({
    mode,
    navKind,
    hasActiveSearch,
    hasActiveFilter,
    libraryTotal,
  });
  if (kind === "trash") {
    return <TrashEmpty />;
  }
  if (kind === "folder") {
    return <FolderEmpty folderId={folderId} downloading={downloading} />;
  }
  if (kind === "library") {
    return <LibraryEmpty />;
  }
  if (kind === "uncategorized") {
    return <UncategorizedEmpty />;
  }
  if (kind === "inbox") {
    return <InboxEmpty />;
  }
  if (kind === "section" && mode !== "library" && mode !== "trash") {
    return <LibrarySectionEmpty mode={mode} />;
  }
  return (
    <MatchesEmpty
      query={searchText}
      filtered={hasActiveFilter}
      onReset={resetFilters}
    />
  );
}

/** Owns the marquee rectangle so each pointer move re-renders only the marquee, not the grid. */
function LibraryMarquee() {
  const { rectangle } = useRectangleSelection();
  return rectangle ? <SelectionMarquee rectangle={rectangle} /> : null;
}

export function LibraryView() {
  const data = useLibraryState();
  const nav = useLibraryNav() ?? ALL;
  const folders = useFolders();
  const paging = useSavePaging();
  const [folderViews] = usePrefs("folderViews");
  const folderId = nav.kind === "folder" ? nav.id : null;
  const reviewing = nav.kind === "inbox";
  const pinnedIds = data.paging.pinnedIds;
  const { allIds: pagedAllIds, loadMore: loadMorePages } = data.paging;
  const relatedCount = data.paging.relatedCount;
  const matches = useMemo(
    () =>
      relatedCount === 0
        ? data.filtered
        : data.filtered.slice(0, -relatedCount),
    [data.filtered, relatedCount],
  );
  const related = useMemo(
    () => (relatedCount === 0 ? NO_SAVES : data.filtered.slice(-relatedCount)),
    [data.filtered, relatedCount],
  );
  const showRelatedEmpty =
    data.paging.relatedSettled && matches.length === 0 && relatedCount > 0;
  const relatedEmpty = showRelatedEmpty ? (
    <MatchesEmpty
      query={data.searchText}
      filtered={data.hasActiveFilter}
      relatedShown
      size="card"
      className={styles["related-empty"]}
      onReset={resetFilters}
    />
  ) : null;
  const sections = useMemo(
    () => splitPinned(matches, pinnedIds),
    [matches, pinnedIds],
  );
  const pinnedCount = sections.pinned.length;
  const collapsed =
    pinnedCount > 0 &&
    folderId !== null &&
    (folderViews[folderId]?.pinnedCollapsed ?? false);
  const lead = collapsed ? NO_SAVES : sections.pinned;
  /** Navigation, ranges and the result count follow display order and skip collapsed pinned Saves. */
  const visibleIds = useMemo(
    () =>
      pinnedCount === 0
        ? data.filteredIds
        : [...lead, ...sections.contents, ...related].map((save) => save.id),
    [data.filteredIds, lead, pinnedCount, related, sections.contents],
  );
  const allIds = useMemo(() => {
    if (!collapsed) {
      return pagedAllIds;
    }
    const hidden = new Set(sections.pinned.map((save) => save.id));
    return async () =>
      (await pagedAllIds())?.filter((id) => !hidden.has(id)) ?? null;
  }, [collapsed, pagedAllIds, sections.pinned]);
  const togglePinned = useCallback(() => {
    if (folderId) {
      void saveFolderPresentation(folderId, { pinnedCollapsed: !collapsed });
    }
  }, [collapsed, folderId]);
  const importFolder = importFolderFor({ mode: data.mode, nav, folders });
  const actions = useCardActions(
    visibleIds,
    data.mode,
    data.sourceFilter,
    importFolder,
  );
  useGridHotkeys(visibleIds);

  const canLoadAnotherPage = data.paging.hasMore && !data.paging.loading;
  const hasChildFolders =
    nav.kind === "folder" &&
    folders.some((folder) => folder.parentId === nav.id);
  const filtering = data.hasActiveSearch || data.hasActiveFilter;
  const downloading = useFolderDownloading(
    nav.kind === "folder" ? nav.id : null,
  );
  const onEndReached = useCallback(
    (jumped: boolean) => {
      void loadMorePages(jumped ? JUMP_PAGE_SIZE : undefined);
    },
    [loadMorePages],
  );
  const remaining = data.paging.hasMore
    ? Math.max(0, data.paging.total - data.filtered.length)
    : 0;
  /**
   * A new scope clears its page before the first answer arrives. Publishing
   * that empty list under the new key makes an open preview treat the Save as gone.
   */
  const publishedKey = useRef<string | null>(null);
  const [reconcileSelection] = useState(createSelectionReconciler);

  useEffect(() => () => resultNavigation.clearSource(), []);

  useEffect(() => {
    const key = data.paging.queryKey;
    const unsettled =
      publishedKey.current !== key &&
      data.paging.loading &&
      data.filteredIds.length === 0 &&
      !data.paging.settledEmpty;
    if (unsettled) return;
    publishedKey.current = key;
    libraryViewContext.set(data.filteredIds, data.mode, data.paging.total);
    /** Inbox review covers this grid and publishes its own queue, so the viewer steps through that instead. */
    if (!reviewing) {
      resultNavigation.setSource({
        key,
        total: data.paging.total - (collapsed ? pinnedCount : 0),
        loadedIds: data.paging.loadedIds,
        ids: visibleIds,
        allIds,
        loadMore: () => loadMorePages(),
      });
    }
    /** After setSource, so an open preview has already followed a departed Save to its neighbor. */
    reconcileSelection({
      key,
      ids: data.filteredIds,
      settled: !data.paging.loading,
    });
  }, [
    allIds,
    collapsed,
    data.filteredIds,
    data.mode,
    loadMorePages,
    data.paging.loading,
    data.paging.queryKey,
    data.paging.settledEmpty,
    data.paging.total,
    data.paging.loadedIds,
    pinnedCount,
    reconcileSelection,
    reviewing,
    visibleIds,
  ]);

  return (
    <SaveCollectionContextMenu
      acceptsBackground={isLibraryBackgroundTarget}
      buildBackgroundItems={() => buildEmptyGalleryMenu(importFolder?.id)}
    >
      <LibraryGrid.Root
        data-library-grid=""
        onDragOver={actions.onDragOver}
        onDrop={(e) => void actions.onDrop(e)}
      >
        {nav.kind === "folder" ? null : relatedEmpty}
        {data.paging.error ? (
          <div role="alert">
            {data.paging.error}{" "}
            <Button
              type="button"
              size="xs"
              variant="text"
              onClick={() => void data.paging.retry()}
            >
              Try Again
            </Button>
          </div>
        ) : !data.bootReady ||
          (data.paging.loading &&
            data.filtered.length === 0 &&
            !data.paging.settledEmpty) ? (
          <LibraryLoading />
        ) : data.filtered.length === 0 && (!hasChildFolders || filtering) ? (
          <LibraryEmptyState
            mode={data.mode}
            navKind={nav.kind}
            folderId={nav.kind === "folder" ? nav.id : undefined}
            hasActiveSearch={data.hasActiveSearch}
            hasActiveFilter={data.hasActiveFilter}
            searchText={data.searchText}
            libraryTotal={paging.total}
            downloading={downloading}
          />
        ) : nav.kind === "folder" ? (
          <FolderBrowser
            parentId={nav.id}
            contentCount={Math.max(
              0,
              data.paging.total - data.paging.relatedTotal - pinnedCount,
            )}
            onlyRelated={matches.length === 0 && relatedCount > 0}
            downloading={filtering ? 0 : downloading}
            pinned={
              pinnedCount > 0
                ? { count: pinnedCount, collapsed, onToggle: togglePinned }
                : undefined
            }
          >
            {(divider) =>
              data.filtered.length > 0 ? (
                <>
                  {relatedEmpty}
                  <LayoutSwitcher
                    viewMode={data.viewMode}
                    saves={sections.contents}
                    lead={lead}
                    divider={divider}
                    related={related}
                    multiSelectActive={actions.multiSelectActive}
                    fadeTrashed={data.mode !== "trash"}
                    onClick={actions.handleCardClick}
                    onPick={actions.handleCardPick}
                    onAuxClick={actions.handleCardAuxClick}
                    onDoubleClick={actions.focus}
                    remaining={remaining}
                    onEndReached={canLoadAnotherPage ? onEndReached : undefined}
                  />
                </>
              ) : null
            }
          </FolderBrowser>
        ) : (
          <LayoutSwitcher
            viewMode={data.viewMode}
            saves={matches}
            related={related}
            multiSelectActive={actions.multiSelectActive}
            fadeTrashed={data.mode !== "trash"}
            onClick={actions.handleCardClick}
            onPick={actions.handleCardPick}
            onAuxClick={actions.handleCardAuxClick}
            onDoubleClick={actions.focus}
            remaining={remaining}
            onEndReached={canLoadAnotherPage ? onEndReached : undefined}
          />
        )}
        <LibraryMarquee />
        <HoverPreview />
      </LibraryGrid.Root>
    </SaveCollectionContextMenu>
  );
}
