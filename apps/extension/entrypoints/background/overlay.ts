import { sendOverlayMessage } from "@/utils/overlay-messaging";
import type { OverlayRequest, OverlayToast } from "@/utils/overlay-messaging";
import { getSettings } from "@/utils/settings";
import { flashBadge } from "./badge";
import { overlayAppearance } from "./library";

const OVERLAY_SCRIPT = "/content-scripts/overlay.js";

/** Browser pages, store listings, and PDFs refuse scripts, so callers fall back to the toolbar badge. */
export async function showOverlay(
  tabId: number,
  request: OverlayRequest | Promise<OverlayRequest>,
): Promise<boolean> {
  const [resolved, appearance] = await Promise.all([
    request,
    overlayAppearance(),
  ]);
  const message = { request: resolved, appearance };
  try {
    return await sendOverlayMessage("show", message, tabId);
  } catch {
    /** Injecting again would invalidate a live overlay, so only inject when none answered. */
  }
  try {
    await browser.scripting.executeScript({
      target: { tabId },
      files: [OVERLAY_SCRIPT],
    });
    return await sendOverlayMessage("show", message, tabId);
  } catch {
    return false;
  }
}

/** Clears toasts before a screenshot so Pond's own UI isn't in the image. */
export async function hideOverlay(tabId: number): Promise<void> {
  const hidden = await sendOverlayMessage(
    "show",
    { request: { view: "clear" }, appearance: { theme: null, mode: null } },
    tabId,
  ).catch(() => false);
  if (hidden) {
    await new Promise((resolve) => {
      setTimeout(resolve, 80);
    });
  }
}

/** Shows the save on the page when confirmations are on, otherwise on the toolbar icon. */
export async function announce(
  tabId: number | undefined,
  toast: OverlayToast,
): Promise<void> {
  const { confirmations } = await getSettings();
  if (
    tabId !== undefined &&
    confirmations &&
    (await showOverlay(tabId, { view: "toast", toast }))
  ) {
    return;
  }
  flashBadge(tabId, toast.status);
}
