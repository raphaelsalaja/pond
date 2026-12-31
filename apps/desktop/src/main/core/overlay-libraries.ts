/** The overlays that belong to the whole app and open for one Library at a time. */
type Overlay = "quickCapture" | "fileRing";

/**
 * The Library each overlay opened for: the id of one a second window shows, or null for
 * the first window's. The first window changing Library closes only what opened for it.
 */
const openedFor = new Map<Overlay, string | null>();

export function noteOverlayLibrary(
  overlay: Overlay,
  libraryId: string | null,
): void {
  openedFor.set(overlay, libraryId);
}

/** The Library the overlay opened for last. Null is the first window's. */
export function overlayLibrary(overlay: Overlay): string | null {
  return openedFor.get(overlay) ?? null;
}
