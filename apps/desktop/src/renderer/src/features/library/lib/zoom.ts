import { messages } from "@shared/i18n";

const t = messages("libraryMenus");

const ZOOM_MIN = 80;
const ZOOM_MAX = 360;
export const ZOOM_DEFAULT = 130;
export const ZOOM_STORAGE_KEY = "pond.gridZoom";

export const ZOOM_STEPS: ReadonlyArray<{ value: number; label: string }> = [
  { value: ZOOM_MIN, label: t("viewZoomTinyLabel") },
  { value: 105, label: t("viewZoomSmallLabel") },
  { value: ZOOM_DEFAULT, label: t("viewZoomMediumLabel") },
  { value: 155, label: t("viewZoomLargeLabel") },
  { value: 185, label: t("viewZoomHugeLabel") },
  { value: 215, label: t("viewZoomExtraLargeLabel") },
  { value: 240, label: t("viewZoomGiantLabel") },
  { value: 280, label: t("viewZoomPixelsValue", { size: 280 }) },
  { value: 320, label: t("viewZoomPixelsValue", { size: 320 }) },
  { value: ZOOM_MAX, label: t("viewZoomPixelsValue", { size: ZOOM_MAX }) },
];

/** Tiles need a positive width; the steps' range only bounds the zoom shortcuts. */
export function clampZoom(n: number): number {
  return Math.max(1, Math.round(n));
}

export function nearestZoomIndex(zoom: number): number {
  let best = 0;
  let bestDelta = Number.POSITIVE_INFINITY;
  ZOOM_STEPS.forEach((step, index) => {
    const delta = Math.abs(zoom - step.value);
    if (delta < bestDelta) {
      best = index;
      bestDelta = delta;
    }
  });
  return best;
}
