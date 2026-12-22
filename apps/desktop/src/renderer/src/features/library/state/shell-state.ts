import { useDeferredValue, useLayoutEffect, useState } from "react";
import {
  useDetailsWidth,
  useSidebarWidth,
} from "@/features/library/state/library-chrome";
import { useShellLayout } from "@/features/library/state/shell-layout";
import { observeSettledSize } from "@/shared/lib/settled-resize";
import { useInterfaceZoom } from "@/shared/state/interface-zoom";

const MAIN_PADDING_INLINE = 24;
const GRID_PADDING = MAIN_PADDING_INLINE * 2;

interface PaneWidths {
  sidebarOpen: boolean;
  sidebarWidth: number;
  detailsOpen?: boolean;
  detailsWidth?: number;
}

interface GridMeasurement {
  measured: boolean;
  occupiedWidth: number;
  width: number;
}

export function occupiedPaneWidth(panes: PaneWidths): number {
  return (
    (panes.sidebarOpen ? panes.sidebarWidth : 0) +
    (panes.detailsOpen ? (panes.detailsWidth ?? 0) : 0)
  );
}

export function predictGridWidth(
  measuredWidth: number,
  measuredOccupiedWidth: number,
  currentOccupiedWidth: number,
  paneWidthScale = 1,
): number {
  return Math.max(
    0,
    measuredWidth +
      measuredOccupiedWidth -
      currentOccupiedWidth * paneWidthScale,
  );
}

export function gridContentWidth(viewport: HTMLElement): number {
  const { paddingLeft, paddingRight } = getComputedStyle(viewport);
  return Math.max(
    0,
    viewport.clientWidth -
      (Number.parseFloat(paddingLeft) || 0) -
      (Number.parseFloat(paddingRight) || 0),
  );
}

const RAIL_WIDTH = 64;

/** Before the first measurement, leave room for the panes the shell already shows. */
function fallbackWidth(occupiedWidth: number, paneWidthScale: number): number {
  if (!globalThis.window) return 0;
  return Math.max(
    0,
    window.innerWidth -
      RAIL_WIDTH * Math.max(1, paneWidthScale) -
      occupiedWidth * paneWidthScale -
      GRID_PADDING,
  );
}

export function estimatedMeasurement(
  occupiedWidth: number,
  paneWidthScale: number,
): GridMeasurement {
  return {
    measured: false,
    occupiedWidth: occupiedWidth * paneWidthScale,
    width: fallbackWidth(occupiedWidth, paneWidthScale),
  };
}

function measuredOccupiedPaneWidth(viewport: HTMLElement): number {
  const shell = viewport.closest("[data-slot=window]");
  let width = 0;
  for (const side of ["left", "right"]) {
    width +=
      shell
        ?.querySelector<HTMLElement>(
          `:scope > [data-slot=panes] > [data-slot=${side}]`,
        )
        ?.getBoundingClientRect().width ?? 0;
  }
  return width;
}

function useGridWidth() {
  const { leftOpen, rightOpen } = useShellLayout();
  const sidebarWidth = useSidebarWidth();
  const detailsWidth = useDetailsWidth();
  const occupiedWidth = occupiedPaneWidth({
    sidebarOpen: leftOpen,
    sidebarWidth,
    detailsOpen: rightOpen,
    detailsWidth,
  });
  const paneWidthScale = 1 / useInterfaceZoom();
  const [measurement, setMeasurement] = useState<GridMeasurement>(() =>
    estimatedMeasurement(occupiedWidth, paneWidthScale),
  );

  useLayoutEffect(() => {
    const viewport = document.querySelector<HTMLElement>(
      "[data-library-grid-viewport]",
    );
    if (!viewport) return;

    return observeSettledSize(
      viewport,
      () => {
        const next = gridContentWidth(viewport);
        const nextOccupiedWidth = measuredOccupiedPaneWidth(viewport);
        setMeasurement((current) =>
          current.measured &&
          current.width === next &&
          current.occupiedWidth === nextOccupiedWidth
            ? current
            : { measured: true, occupiedWidth: nextOccupiedWidth, width: next },
        );
      },
      { continuous: true },
    );
  }, []);

  return {
    measured: measurement.measured,
    width: predictGridWidth(
      measurement.width,
      measurement.occupiedWidth,
      occupiedWidth,
      paneWidthScale,
    ),
  };
}

/**
 * Keep width-driven card packing out of the urgent column-toggle render. The
 * first measurement after mount lands before paint, so it is never deferred.
 */
export function useDeferredGridWidth(): number {
  const { measured, width } = useGridWidth();
  const deferredWidth = useDeferredValue(width);
  const deferredMeasured = useDeferredValue(measured);
  return measured && !deferredMeasured ? width : deferredWidth;
}
