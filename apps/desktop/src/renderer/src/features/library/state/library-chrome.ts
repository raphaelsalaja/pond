import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import { markLibraryLayoutTransition } from "@/features/library/lib/library-layout-transition";
import type { LibraryNav } from "@/shared/lib/library-nav";
import { currentRouteMeta, useRouteMeta } from "@/shared/lib/route-meta";
import { useInterfaceZoom } from "@/shared/state/interface-zoom";

export type { LibraryNav } from "@/shared/lib/library-nav";

export const SIDEBAR_WIDTH_DEFAULT = 304;
export const SIDEBAR_WIDTH_MIN = 220;
export const SIDEBAR_WIDTH_MAX = 460;

export const DETAILS_WIDTH_DEFAULT = 320;
const DETAILS_WIDTH_MIN = 280;
export const DETAILS_WIDTH_MAX = 480;

/** The least room a column's content needs, in its own zoomed pixels, before labels are cut off. */
const SIDEBAR_CONTENT_MIN = 176;
const DETAILS_CONTENT_MIN = 220;

/** Columns keep one size on screen while their content zooms, so the minimum rises with the zoom. */
export function sidebarMinWidth(zoom: number): number {
  return Math.max(SIDEBAR_WIDTH_MIN, Math.round(SIDEBAR_CONTENT_MIN * zoom));
}

export function detailsMinWidth(zoom: number): number {
  return Math.max(DETAILS_WIDTH_MIN, Math.round(DETAILS_CONTENT_MIN * zoom));
}

function readFlag(key: string, fallback: boolean): boolean {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored === "0") {
      return false;
    }
    if (stored === "1") {
      return true;
    }
  } catch {
    /** Storage can be blocked; the default applies. */
  }
  return fallback;
}

function readWidth(
  key: string,
  fallback: number,
  min: number,
  max: number,
): number {
  try {
    const stored = window.localStorage.getItem(key);
    if (stored === null) {
      return fallback;
    }
    const next = Number.parseInt(stored, 10);
    if (!Number.isFinite(next)) return fallback;
    return Math.min(max, Math.max(min, next));
  } catch {
    return fallback;
  }
}

function writeWidth(key: string, width: number): void {
  try {
    window.localStorage.setItem(key, String(width));
  } catch {
    /** Storage can be full or blocked; the in-memory state still applies. */
  }
}

export type SidebarPanel =
  | "library"
  | "fish"
  | "canvases"
  | "inbox"
  | "downloads"
  | "sources"
  | "tags";

interface ChromeState {
  sidebarPanel: SidebarPanel;
  sidebarOpen: boolean;
  sidebarWidth: number;
  detailsOpen: boolean;
  detailsWidth: number;
}

const store = new Store<ChromeState>({
  sidebarPanel: "library",
  sidebarOpen: readFlag("pond.sidebar", true),
  sidebarWidth: readWidth(
    "pond.sidebarWidth",
    SIDEBAR_WIDTH_DEFAULT,
    SIDEBAR_WIDTH_MIN,
    SIDEBAR_WIDTH_MAX,
  ),
  detailsOpen: readFlag("pond.details", true),
  detailsWidth: readWidth(
    "pond.detailsWidth",
    DETAILS_WIDTH_DEFAULT,
    DETAILS_WIDTH_MIN,
    DETAILS_WIDTH_MAX,
  ),
});

export const libraryChrome = {
  getState(): ChromeState {
    return store.state;
  },
  setSidebarPanel(sidebarPanel: SidebarPanel): void {
    store.setState((s) =>
      s.sidebarPanel === sidebarPanel ? s : { ...s, sidebarPanel },
    );
  },
  toggleSidebar(): void {
    markLibraryLayoutTransition();
    store.setState((s) => {
      const sidebarOpen = !s.sidebarOpen;
      try {
        window.localStorage.setItem("pond.sidebar", sidebarOpen ? "1" : "0");
      } catch {
        /** Storage can be full or blocked; the in-memory state still applies. */
      }
      return { ...s, sidebarOpen };
    });
  },
  setSidebarWidth(sidebarWidth: number): void {
    const next = Math.min(
      SIDEBAR_WIDTH_MAX,
      Math.max(SIDEBAR_WIDTH_MIN, Math.round(sidebarWidth)),
    );
    writeWidth("pond.sidebarWidth", next);
    store.setState((s) =>
      s.sidebarWidth === next ? s : { ...s, sidebarWidth: next },
    );
  },
  setDetailsOpen(detailsOpen: boolean): void {
    if (store.state.detailsOpen === detailsOpen) return;
    markLibraryLayoutTransition();
    try {
      window.localStorage.setItem("pond.details", detailsOpen ? "1" : "0");
    } catch {
      /** Storage can be full or blocked; the in-memory state still applies. */
    }
    store.setState((s) => ({ ...s, detailsOpen }));
  },
  toggleDetails(): void {
    libraryChrome.setDetailsOpen(!store.state.detailsOpen);
  },
  /** Hides the sidebar and Details if either shows, else shows both. A column the page doesn't have keeps its state. */
  toggleSidebars(): void {
    const meta = currentRouteMeta();
    const hasSidebar = !meta?.sidebarHidden && !meta?.railOnly;
    const hasDetails = meta?.details !== null;
    const { sidebarOpen, detailsOpen } = store.state;
    const open = !((hasSidebar && sidebarOpen) || (hasDetails && detailsOpen));
    if (hasSidebar && sidebarOpen !== open) libraryChrome.toggleSidebar();
    if (hasDetails) libraryChrome.setDetailsOpen(open);
  },
  setDetailsWidth(detailsWidth: number): void {
    const next = Math.min(
      DETAILS_WIDTH_MAX,
      Math.max(DETAILS_WIDTH_MIN, Math.round(detailsWidth)),
    );
    writeWidth("pond.detailsWidth", next);
    store.setState((s) =>
      s.detailsWidth === next ? s : { ...s, detailsWidth: next },
    );
  },
};

/** The collection the committed route shows; `null` on pages like Settings or a Canvas. */
export function useLibraryNav(): LibraryNav | null {
  return useRouteMeta().nav;
}

/** The collection the latest navigation is heading to, for event handlers. */
export function getLibraryNav(): LibraryNav | null {
  return currentRouteMeta()?.nav ?? null;
}

export function useSidebarPanel(): SidebarPanel {
  return useSelector(store, (s) => s.sidebarPanel);
}

export function useSidebarOpen(): boolean {
  return useSelector(store, (s) => s.sidebarOpen);
}

/** The width on screen. Zoom raises it without changing the saved width, which returns at 100%. */
export function useSidebarWidth(): number {
  const width = useSelector(store, (s) => s.sidebarWidth);
  return Math.max(sidebarMinWidth(useInterfaceZoom()), width);
}

export function useDetailsOpen(): boolean {
  return useSelector(store, (s) => s.detailsOpen);
}

export function useDetailsWidth(): number {
  const width = useSelector(store, (s) => s.detailsWidth);
  return Math.max(detailsMinWidth(useInterfaceZoom()), width);
}
