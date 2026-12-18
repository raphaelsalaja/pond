import { Window } from "@pond/ui";
import { isElement } from "@pond/ui/dom";
import { Outlet } from "@tanstack/react-router";
import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import {
  LibrarySearch,
  LibrarySearchActions,
} from "@/features/library/components/chrome";
import { Filmstrip } from "@/features/library/components/filmstrip";
import { InboxReview } from "@/features/library/components/inbox-review";
import {
  NoteDock,
  preloadDockedNote,
  useNoteDockMemory,
  useViewerSaveId,
} from "@/features/library/components/note-dock";
import { RailPages } from "@/features/library/components/rail-pages";
import {
  SaveSplitPane,
  useSaveSplitMemory,
} from "@/features/library/components/save-split";
import { NotificationBridge } from "@/features/notifications";
import {
  openSave,
  resultNavigation,
  saveSplit,
  selection,
  useSaveSplitLayout,
  useSelectionCursor,
} from "@/features/saves/navigation";
import { setViewerToolbarHost } from "@/features/saves/viewer-toolbar";
import { SearchChrome } from "@/shared/components/search-chrome";
import {
  lazyWithPreload,
  preloadWhenIdle,
} from "@/shared/lib/lazy-with-preload";
import { useRouteMeta } from "@/shared/lib/route-meta";
import { setPageToolbarHost } from "@/shared/state/page-toolbar";
import styles from "./styles.module.css";

/** The viewers bring the editor, Markdown and code highlighting, which the grid's first paint does not need. */
const SaveDetailPage = lazyWithPreload(async () => {
  const [module] = await Promise.all([
    import("@/features/library/components/save-detail-page"),
    preloadDockedNote(),
  ]);
  return module.SaveDetailPage;
});

/** Whether focus is on the grid's cards, which keep their keys beside the viewer. */
function gridHasFocus(): boolean {
  return (
    isElement(document.activeElement) &&
    document.activeElement.closest("[data-save-collection]") !== null
  );
}

/**
 * Keeps the grid and the viewer on one Save while they share the row:
 * selecting a card shows it in the viewer, and stepping in the viewer
 * scrolls the grid to the Save it moved to.
 */
function useSplitFollow(split: boolean, saveId: string | null): void {
  const cursor = useSelectionCursor();
  useEffect(() => {
    if (!split || !cursor || cursor === saveId) return;
    openSave(cursor, { replace: true });
  }, [split, cursor, saveId]);
  useEffect(() => {
    if (!split || !saveId || gridHasFocus()) return;
    void resultNavigation.reveal(saveId);
  }, [split, saveId]);
}

export function Library() {
  const { surface, nav } = useRouteMeta();
  const grid = surface === "grid";
  const reviewing = grid && nav?.kind === "inbox";
  const layout = useSaveSplitLayout();
  const splitActive = layout !== "off" && grid && !reviewing;
  useLayoutEffect(() => {
    saveSplit.setActive(splitActive);
    return () => saveSplit.setActive(false);
  }, [splitActive]);
  const saveId = useViewerSaveId(splitActive);
  useNoteDockMemory();
  useSaveSplitMemory();
  useEffect(() => preloadWhenIdle(SaveDetailPage.preload), []);
  const saveOpen = saveId !== null;
  /** The open Save shows beside the grid instead of over it. */
  const split = splitActive && saveOpen && layout === "side";
  /** The open Save shows over the grid, above a strip of its thumbnails. */
  const filmstrip = splitActive && saveOpen && layout === "filmstrip";
  /** Either way the docked Note waits until the Save closes. */
  useSplitFollow(split || filmstrip, saveId);

  const wasOpen = useRef(saveOpen);
  /**
   * Focus only lands once this commit lifts `inert` from the grid, not when the URL changes. Inbox review keeps the grid covered and focuses its own deck.
   * Focus already in the docked Note stays there, as when the Note was just docked from the viewer.
   */
  useLayoutEffect(() => {
    const closed = wasOpen.current && !saveOpen;
    wasOpen.current = saveOpen;
    if (!closed || !grid || reviewing) return;
    const cursor = selection.getCursor();
    if (!cursor) return;
    const writing = isElement(document.activeElement)
      ? document.activeElement.closest("[data-note-dock]") !== null
      : false;
    void resultNavigation.reveal(cursor, { focus: !writing });
  }, [saveOpen, grid, reviewing]);

  const covered = (saveOpen && !split) || reviewing;

  return (
    <>
      <Window.Header>
        {split ? (
          <div className={styles.split}>
            <SearchChrome.Bar className={styles.search}>
              <LibrarySearch />
              <LibrarySearchActions />
            </SearchChrome.Bar>
            <div className={styles["viewer-pane"]} ref={setViewerToolbarHost} />
          </div>
        ) : saveOpen ? (
          <div className={styles.viewer} ref={setViewerToolbarHost} />
        ) : grid ? (
          <SearchChrome.Bar>
            <LibrarySearch />
            <LibrarySearchActions />
          </SearchChrome.Bar>
        ) : (
          <div ref={setPageToolbarHost} />
        )}
      </Window.Header>
      <Window.Body className={styles.body}>
        <div className={styles.stage}>
          {surface === "rail" ? null : (
            <div
              className={styles.surface}
              data-suppressed={(saveOpen && !split) || undefined}
              inert={covered || undefined}
              aria-hidden={covered || undefined}
            >
              <Outlet />
            </div>
          )}
          {grid ? <InboxReview /> : null}
          {saveId !== null && !split ? (
            <div className={styles.overlay}>
              <div className={styles.view}>
                <Suspense fallback={null}>
                  <SaveDetailPage id={saveId} />
                </Suspense>
              </div>
              {filmstrip ? <Filmstrip saveId={saveId} /> : null}
            </div>
          ) : null}
          <RailPages />
          <NotificationBridge />
        </div>
        {split && saveId !== null ? (
          <SaveSplitPane>
            <Suspense fallback={null}>
              <SaveDetailPage id={saveId} split />
            </Suspense>
          </SaveSplitPane>
        ) : filmstrip ? null : (
          <NoteDock />
        )}
      </Window.Body>
    </>
  );
}
