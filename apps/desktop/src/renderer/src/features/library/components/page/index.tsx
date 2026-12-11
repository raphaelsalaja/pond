import { Window } from "@pond/ui";
import { isElement } from "@pond/ui/dom";
import { Outlet } from "@tanstack/react-router";
import { Suspense, useEffect, useLayoutEffect, useRef } from "react";
import {
  LibrarySearch,
  LibrarySearchActions,
} from "@/features/library/components/chrome";
import { InboxReview } from "@/features/library/components/inbox-review";
import {
  NoteDock,
  preloadDockedNote,
  useNoteDockMemory,
  useViewerSaveId,
} from "@/features/library/components/note-dock";
import { RailPages } from "@/features/library/components/rail-pages";
import { NotificationBridge } from "@/features/notifications";
import { resultNavigation, selection } from "@/features/saves/navigation";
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

export function Library() {
  const { surface, nav } = useRouteMeta();
  const saveId = useViewerSaveId();
  useNoteDockMemory();
  useEffect(() => preloadWhenIdle(SaveDetailPage.preload), []);
  const saveOpen = saveId !== null;
  const grid = surface === "grid";

  const reviewing = grid && nav?.kind === "inbox";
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

  const covered = saveOpen || reviewing;

  return (
    <>
      <Window.Header>
        {saveOpen ? (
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
              data-suppressed={saveOpen || undefined}
              inert={covered || undefined}
              aria-hidden={covered || undefined}
            >
              <Outlet />
            </div>
          )}
          {grid ? <InboxReview /> : null}
          {saveId !== null ? (
            <div className={styles.overlay}>
              <Suspense fallback={null}>
                <SaveDetailPage id={saveId} />
              </Suspense>
            </div>
          ) : null}
          <RailPages />
          <NotificationBridge />
        </div>
        <NoteDock />
      </Window.Body>
    </>
  );
}
