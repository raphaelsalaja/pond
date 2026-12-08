import {
  useDetailsOpen,
  useSidebarOpen,
} from "@/features/library/state/library-chrome";
import { useRouteMeta } from "@/shared/lib/route-meta";
import type { RailPage, ShellDetails } from "@/shared/lib/route-meta";

export type { RailPage, ShellDetails } from "@/shared/lib/route-meta";

/** Reads the committed location, so the Sidebar narrows in the same commit as the page that asks for it, never under the outgoing page while the next one loads. */
export function useRailOnlySidebar(): boolean {
  return useRouteMeta().railOnly;
}

export function useHiddenSidebar(): boolean {
  return useRouteMeta().sidebarHidden;
}

export function useShellDetails(): ShellDetails | null {
  return useRouteMeta().details;
}

export function useRailPage(): RailPage | null {
  return useRouteMeta().railPage;
}

export interface ShellLayout {
  details: ShellDetails | null;
  railOnly: boolean;
  sidebarHidden: boolean;
  leftOpen: boolean;
  rightOpen: boolean;
}

export function useShellLayout(): ShellLayout {
  const details = useShellDetails();
  const railOnly = useRailOnlySidebar();
  const sidebarHidden = useHiddenSidebar();
  const sidebarOpen = useSidebarOpen();
  const detailsOpen = useDetailsOpen();
  return {
    details,
    railOnly,
    sidebarHidden,
    leftOpen: sidebarOpen && !sidebarHidden && !railOnly,
    rightOpen: detailsOpen && details !== null,
  };
}

/**
 * The layout to paint: a route that changes which columns exist resolves in the
 * urgent render, so the incoming page's first frame has its own geometry. Only
 * column toggles within one route keep the deferred value.
 */
export function paintedShellLayout(
  live: ShellLayout,
  deferred: ShellLayout,
): ShellLayout {
  const routeChanged =
    live.details !== deferred.details ||
    live.railOnly !== deferred.railOnly ||
    live.sidebarHidden !== deferred.sidebarHidden;
  return routeChanged ? live : deferred;
}
