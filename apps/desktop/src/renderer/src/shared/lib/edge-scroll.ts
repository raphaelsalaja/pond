const EDGE_SCROLL_ZONE = 36;
const EDGE_SCROLL_SPEED_PER_PIXEL = 36;
const MAX_EDGE_SCROLL_SPEED = 1800;
/** A hitched frame is animation catch-up, not extra drag distance. */
const MAX_SCROLL_FRAME_MS = 50;

function edgeScrollSpeed(distance: number): number {
  return Math.min(
    MAX_EDGE_SCROLL_SPEED,
    distance * EDGE_SCROLL_SPEED_PER_PIXEL,
  );
}

export function edgeScrollStep({
  pointerY,
  viewport,
  elapsedMs,
}: {
  pointerY: number;
  viewport: { top: number; bottom: number };
  elapsedMs: number;
}): number {
  const topDistance = viewport.top + EDGE_SCROLL_ZONE - pointerY;
  const bottomDistance = pointerY - (viewport.bottom - EDGE_SCROLL_ZONE);
  const velocity =
    topDistance > 0
      ? -edgeScrollSpeed(topDistance)
      : bottomDistance > 0
        ? edgeScrollSpeed(bottomDistance)
        : 0;
  const frameMs = Math.min(MAX_SCROLL_FRAME_MS, Math.max(0, elapsedMs));
  return (velocity * frameMs) / 1000;
}
