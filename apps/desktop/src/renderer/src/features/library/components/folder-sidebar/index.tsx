import { Sidebar } from "@pond/ui";
import { isNode } from "@pond/ui/dom";
import { Suspense, useEffect, useLayoutEffect } from "react";
import type { MouseEvent } from "react";
import {
  CANVASES_PATH,
  CanvasesSection,
  canvases,
  canvasIdFromPath,
  useCanvasEditingId,
  useHydrateCanvases,
} from "@/features/canvas";
import { DownloadsSidebar } from "@/features/downloads";
import {
  FishSection,
  fish,
  fishIdFromPath,
  useFishEditingId,
  useHydrateFish,
} from "@/features/fish";
import { SmartFoldersSection } from "@/features/library/components/smart-folders";
import {
  useEditingFolderId,
  useFolders,
} from "@/features/library/state/folders";
import { lastGridHrefOutsideInbox } from "@/features/library/state/last-grid";
import {
  libraryChrome,
  useLibraryNav,
  useSidebarPanel,
} from "@/features/library/state/library-chrome";
import type {
  LibraryNav,
  SidebarPanel,
} from "@/features/library/state/library-chrome";
import {
  useEditingSavedViewId,
  useHydrateSavedViews,
} from "@/features/library/state/saved-views";
import { useActiveViewId } from "@/features/library/state/view-store";
import { SourcesSidebar } from "@/features/sources";
import {
  parseSourceDetailPath,
  SourceDetailSidebar,
  SourceDetailsPageSchema,
} from "@/features/sources/detail";
import { TagsSidebar } from "@/features/tags";
import { useRouteLocation } from "@/shared/hooks/use-route-location";
import { getAppHistory } from "@/shared/lib/app-router";
import {
  lazyWithPreload,
  preloadWhenIdle,
} from "@/shared/lib/lazy-with-preload";
import { EXPLORE_PATH } from "@/shared/lib/open-explore";
import { usePrefs } from "@/shared/state/prefs";
import { LibraryDestinations } from "./destinations";
import { FolderTree } from "./folder-tree";
import { InboxList } from "./inbox-list";
import { selectLibraryNav } from "./navigation";
import { isRailPage, Rail } from "./rail";
import type { RailItem, RailSection } from "./rail";
import { LibraryHeader, SidebarMenu } from "./sidebar-menu";
import styles from "./styles.module.css";

/** Dialogs rendered from sidebar rows portal out of the sidebar, but React still bubbles their right-clicks here. */
function keepPortaledContextMenus(event: MouseEvent<HTMLDivElement>) {
  if (isNode(event.target) && !event.currentTarget.contains(event.target)) {
    event.stopPropagation();
  }
}

const SettingsSidebar = lazyWithPreload(() =>
  import("@/features/settings/sidebar").then(
    (module) => module.SettingsSidebar,
  ),
);

type RoutePanel = Extract<
  SidebarPanel,
  "inbox" | "downloads" | "sources" | "tags"
>;

const SOURCES_NAV: LibraryNav = { kind: "sources" };

interface LastOpened {
  canvases: string | null;
  fish: string | null;
}

const lastOpened: LastOpened = {
  canvases: null,
  fish: null,
};

/** A rail section lands on the Canvas or fish you last had open, or the first one in its list. */
function openable(
  entries: ReadonlyArray<{ id: string }>,
  last: string | null,
): string | undefined {
  return entries.find((entry) => entry.id === last)?.id ?? entries[0]?.id;
}

function backToLibrary() {
  getAppHistory()?.push(lastGridHrefOutsideInbox());
}

function routePanel(destination: LibraryNav | null): RoutePanel | null {
  switch (destination?.kind) {
    case "inbox":
    case "downloads":
    case "sources":
    case "tags":
      return destination.kind;
    default:
      return null;
  }
}

/** The route state the rail and the panel both read, so they always agree on the section. */
function useSidebarNav() {
  const nav = useLibraryNav();
  const pathname = useRouteLocation((location) => location.pathname);
  const detailPage = useRouteLocation(
    (location) => SourceDetailsPageSchema.safeParse(location.search.page).data,
  );
  const activeCanvasId = canvasIdFromPath(pathname);
  const canvasIntro = pathname === CANVASES_PATH;
  const activeFishId = fishIdFromPath(pathname);
  const sourceDetail = parseSourceDetailPath(pathname, detailPage);
  const settings = pathname.startsWith("/settings");
  const exploring = pathname === EXPLORE_PATH;
  const destination: LibraryNav | null = settings
    ? null
    : sourceDetail
      ? SOURCES_NAV
      : nav;
  const editingFish = useFishEditingId();
  const editingCanvas = useCanvasEditingId();
  const editingView = useEditingSavedViewId();
  const editingFolder = useEditingFolderId();
  const [sidebar] = usePrefs("sidebar");

  const visible: Array<RailSection> = [
    "library",
    ...(sidebar.sections.fish ? (["fish"] as const) : []),
    ...(sidebar.sections.canvases ? (["canvases"] as const) : []),
  ];

  const route = routePanel(destination);

  function followedSection(): SidebarPanel | null {
    if (editingFish) return "fish";
    if (editingCanvas) return "canvases";
    if (editingView || editingFolder) return "library";
    if (activeFishId) return "fish";
    if (activeCanvasId || canvasIntro) return "canvases";
    return route;
  }

  const follow = followedSection();
  const picked = useSidebarPanel();
  const rail = visible.find((item) => item === picked) ?? null;
  const section: SidebarPanel =
    rail ?? (picked === route && route ? route : "library");
  const panel = settings ? "settings" : section;
  const railPage =
    destination && isRailPage(destination.kind) ? destination.kind : null;
  const railValue: RailItem | null =
    panel === "settings"
      ? null
      : exploring
        ? "explore"
        : panel === "library"
          ? (railPage ?? "library")
          : panel;

  /** A Canvas or fish route picks its own panel through `follow` when it commits, so the panel never swaps beside the outgoing page while the route loads. */
  function pickSection(next: RailSection) {
    if (next === "canvases") {
      if (activeCanvasId || canvasIntro) {
        libraryChrome.setSidebarPanel(next);
        return;
      }
      const id = openable(canvases.snapshot(), lastOpened.canvases);
      if (id) {
        canvases.open(id);
      } else {
        getAppHistory()?.push(CANVASES_PATH);
      }
      return;
    }
    if (next === "fish") {
      const id = activeFishId
        ? null
        : openable(fish.snapshot(), lastOpened.fish);
      if (id) {
        fish.open(id);
        return;
      }
      libraryChrome.setSidebarPanel(next);
      if (!activeFishId && canvasIntro) backToLibrary();
      return;
    }
    libraryChrome.setSidebarPanel(next);
    if (railPage) {
      selectLibraryNav({ kind: "all" });
    } else if (activeCanvasId || activeFishId || canvasIntro || settings) {
      backToLibrary();
    }
  }

  return {
    activeCanvasId,
    activeFishId,
    destination,
    follow,
    panel,
    pickSection,
    railValue,
    sourceDetail,
    visible,
  };
}

export function FolderRail() {
  const { activeCanvasId, activeFishId, railValue, visible, pickSection } =
    useSidebarNav();
  /** The rail opens a Canvas or fish before their sidebar panels have ever rendered. */
  useHydrateCanvases();
  useHydrateFish();
  useLayoutEffect(() => {
    if (activeCanvasId) lastOpened.canvases = activeCanvasId;
    if (activeFishId) lastOpened.fish = activeFishId;
  }, [activeCanvasId, activeFishId]);
  return (
    <Rail value={railValue} sections={visible} onSectionChange={pickSection} />
  );
}

export function FolderSidebar() {
  const {
    activeCanvasId,
    activeFishId,
    destination,
    follow,
    panel,
    sourceDetail,
  } = useSidebarNav();
  const activeViewId = useActiveViewId();
  const folderRows = useFolders();
  useEffect(() => preloadWhenIdle(SettingsSidebar.preload), []);
  useHydrateSavedViews();
  useLayoutEffect(() => {
    if (follow) libraryChrome.setSidebarPanel(follow);
  }, [follow]);

  const scroll = (
    <Sidebar.Scroll
      key={
        panel === "sources" && sourceDetail
          ? `source:${sourceDetail.kind}:${sourceDetail.id}`
          : panel
      }
      className={styles.scroll}
      onContextMenu={keepPortaledContextMenus}
    >
      {panel === "settings" ? (
        <Suspense fallback={null}>
          <SettingsSidebar />
        </Suspense>
      ) : null}
      {panel === "library" ? (
        <>
          <LibraryHeader />
          <LibraryDestinations
            activeViewId={activeViewId}
            destination={destination}
          />
          <SmartFoldersSection active={destination?.kind === "all"} />
          <FolderTree destination={destination} folderRows={folderRows} />
        </>
      ) : null}
      {panel === "fish" ? <FishSection activeId={activeFishId} /> : null}
      {panel === "canvases" ? (
        <CanvasesSection activeId={activeCanvasId} />
      ) : null}
      {panel === "inbox" ? <InboxList /> : null}
      {panel === "downloads" ? <DownloadsSidebar /> : null}
      {panel === "sources" ? (
        sourceDetail ? (
          <SourceDetailSidebar {...sourceDetail} />
        ) : (
          <SourcesSidebar />
        )
      ) : null}
      {panel === "tags" ? <TagsSidebar /> : null}
    </Sidebar.Scroll>
  );

  return (
    <Sidebar.Root
      className={styles.root}
      width="full"
      role="navigation"
      aria-label="Library"
    >
      {panel === "library" ? (
        <SidebarMenu>
          <div className={styles.background}>{scroll}</div>
        </SidebarMenu>
      ) : (
        scroll
      )}
    </Sidebar.Root>
  );
}
