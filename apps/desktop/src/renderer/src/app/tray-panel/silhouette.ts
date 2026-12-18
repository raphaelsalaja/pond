import { clamp } from "@shared/math";

export interface TrayPanelSurfaceRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ARROW_WIDTH = 25.42;
const ARROW_HEIGHT = 12;
const ARROW_TIP_RADIUS = 2.5;
const ARROW_BASE_FILLET = 3;
const PANEL_RADIUS = 16;

function rounded(value: number): number {
  return Math.round(value * 100) / 100;
}

export function trayPanelSilhouettePath({
  panel,
  tipX,
  edge,
  arrowHeight = ARROW_HEIGHT,
}: {
  panel: TrayPanelSurfaceRect;
  tipX: number;
  edge: "top" | "bottom";
  arrowHeight?: number;
}): string {
  const arrowHalf = ARROW_WIDTH / 2;
  const fillet = ARROW_BASE_FILLET * Math.SQRT1_2;
  const tip = ARROW_TIP_RADIUS * Math.SQRT1_2;
  const radius = Math.max(
    0,
    Math.min(PANEL_RADIUS, panel.width / 2, panel.height / 2),
  );
  const silhouetteHeight = panel.height + arrowHeight;
  const minCenter = radius + arrowHalf + ARROW_BASE_FILLET;
  const maxCenter = panel.width - radius - arrowHalf - ARROW_BASE_FILLET;
  const center =
    minCenter <= maxCenter
      ? clamp(tipX - panel.x, minCenter, maxCenter)
      : panel.width / 2;
  const flip = edge === "bottom";
  const originY = flip ? panel.y : panel.y - arrowHeight;
  const sweep = flip ? 0 : 1;
  const point = (x: number, y: number) =>
    `${rounded(panel.x + x)} ${rounded(originY + (flip ? silhouetteHeight - y : y))}`;
  const arc = (x: number, y: number) =>
    `A${rounded(radius)} ${rounded(radius)} 0 0 ${sweep} ${point(x, y)}`;

  const base = arrowHeight;
  const bottom = silhouetteHeight;
  const leftBase = center - arrowHalf;
  const rightBase = center + arrowHalf;

  return [
    `M${point(radius, base)}`,
    `L${point(leftBase - ARROW_BASE_FILLET, base)}`,
    `Q${point(leftBase, base)} ${point(leftBase + fillet, base - fillet)}`,
    `L${point(center - tip, tip)}`,
    `Q${point(center, 0)} ${point(center + tip, tip)}`,
    `L${point(rightBase - fillet, base - fillet)}`,
    `Q${point(rightBase, base)} ${point(rightBase + ARROW_BASE_FILLET, base)}`,
    `L${point(panel.width - radius, base)}`,
    arc(panel.width, base + radius),
    `L${point(panel.width, bottom - radius)}`,
    arc(panel.width - radius, bottom),
    `L${point(radius, bottom)}`,
    arc(0, bottom - radius),
    `L${point(0, base + radius)}`,
    arc(radius, base),
    "Z",
  ].join(" ");
}
