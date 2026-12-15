import { clamp } from "../../../shared/math";
import type { TrayPanelArrow } from "../../../shared/tray-panel-contracts";

export interface Point {
  x: number;
  y: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const TRAY_PANEL_WIDTH = 368;
const TRAY_PANEL_HEIGHT = 560;
const EDGE_GAP = 8;
const ARROW_EDGE_MARGIN = 34;

function distance(area: Rect, point: Point): number {
  const dx = Math.max(area.x - point.x, 0, point.x - (area.x + area.width));
  const dy = Math.max(area.y - point.y, 0, point.y - (area.y + area.height));
  return Math.hypot(dx, dy);
}

/** Centers below the tray icon and slides inward at screen edges, flipping above only when there is no room below. */
export function trayPanelBounds(
  anchor: Rect,
  workAreas: ReadonlyArray<Rect>,
  size: { width: number; height: number } = {
    width: TRAY_PANEL_WIDTH,
    height: TRAY_PANEL_HEIGHT,
  },
): Rect | null {
  const center = {
    x: anchor.x + anchor.width / 2,
    y: anchor.y + anchor.height / 2,
  };
  const area = workAreas.toSorted(
    (left, right) => distance(left, center) - distance(right, center),
  )[0];
  if (!area) return null;

  const width = Math.min(size.width, Math.max(0, area.width - EDGE_GAP * 2));
  const height = Math.min(size.height, Math.max(0, area.height - EDGE_GAP * 2));
  if (width <= 0 || height <= 0) return null;

  const x = Math.round(
    clamp(
      center.x - width / 2,
      area.x + EDGE_GAP,
      area.x + area.width - width - EDGE_GAP,
    ),
  );
  const below = anchor.y + anchor.height;
  const above = anchor.y - height;
  const bottomLimit = area.y + area.height - height - EDGE_GAP;
  const y = Math.round(
    below <= bottomLimit
      ? Math.max(below, area.y)
      : above >= area.y
        ? above
        : clamp(below, area.y, bottomLimit),
  );
  return { x, y, width, height };
}

export function trayPanelArrowPosition(
  anchor: Rect,
  bounds: Rect,
): TrayPanelArrow {
  const centerX = anchor.x + anchor.width / 2;
  const margin = Math.min(ARROW_EDGE_MARGIN, bounds.width / 2);
  return {
    windowX: Math.round(
      clamp(centerX - bounds.x, margin, bounds.width - margin),
    ),
    edge: bounds.y >= anchor.y + anchor.height ? "top" : "bottom",
  };
}

export function trayPanelResizeY(
  bounds: Rect,
  nextHeight: number,
  edge: TrayPanelArrow["edge"],
): number {
  if (edge !== "bottom") return bounds.y;
  return Math.round(bounds.y + bounds.height - nextHeight);
}

/** Clicking the tray first blurs the open panel; ignore that immediate click so it cannot reopen itself. */
export function suppressesTrayReopen(
  closedAt: number,
  now: number,
  windowMs = 350,
): boolean {
  return closedAt > 0 && now - closedAt >= 0 && now - closedAt < windowMs;
}
