import { sendOverlayMessage } from "@/utils/overlay-messaging";
import type { OverlayRequest, OverlayToast } from "@/utils/overlay-messaging";
import type { Appearance } from "@/utils/paint-theme";
import { getSettings } from "@/utils/settings";
import { flashBadge } from "./badge";
import { overlayAppearance } from "./library";

const OVERLAY_SCRIPT = "/content-scripts/overlay.js";
const INJECT_RETRY_ATTEMPTS = 10;
const INJECT_RETRY_DELAY_MS = 50;

export interface OverlayMessage {
  request: OverlayRequest;
  appearance: Appearance;
}

interface OverlayTransportDeps {
  send: (message: OverlayMessage, tabId: number) => Promise<boolean>;
  inject: (tabId: number) => Promise<void>;
  sleep: (ms: number) => Promise<void>;
}

type OverlayMessageFactory = () => Promise<OverlayMessage | null>;

export function createOverlayTransport(deps: OverlayTransportDeps) {
  const queues = new Map<number, Promise<unknown>>();

  function enqueue<T>(tabId: number, work: () => Promise<T>): Promise<T> {
    const previous = queues.get(tabId) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(work);
    queues.set(tabId, next);
    const cleanup = () => {
      if (queues.get(tabId) === next) queues.delete(tabId);
    };
    void next.then(cleanup, cleanup);
    return next;
  }

  async function deliver(
    tabId: number,
    message: OverlayMessage,
  ): Promise<boolean> {
    try {
      return await deps.send(message, tabId);
    } catch {
      /** Injecting again would invalidate a live overlay, so only inject when none answered. */
    }
    try {
      await deps.inject(tabId);
    } catch {
      return false;
    }
    for (let attempt = 0; attempt < INJECT_RETRY_ATTEMPTS; attempt++) {
      if (attempt > 0) await deps.sleep(INJECT_RETRY_DELAY_MS);
      try {
        return await deps.send(message, tabId);
      } catch {
        /** The listener can still be starting right after injection. */
      }
    }
    return false;
  }

  return {
    enqueue,
    show(tabId: number, read: OverlayMessageFactory): Promise<boolean> {
      return enqueue(tabId, async () => {
        const message = await read();
        return message ? deliver(tabId, message) : false;
      });
    },
  };
}

const transport = createOverlayTransport({
  send: (message, tabId) => sendOverlayMessage("show", message, tabId),
  inject: async (tabId) => {
    await browser.scripting.executeScript({
      target: { tabId },
      files: [OVERLAY_SCRIPT],
    });
  },
  sleep: (ms) =>
    new Promise((resolve) => {
      setTimeout(resolve, ms);
    }),
});

/** Browser pages, store listings, and PDFs refuse scripts, so callers fall back to the toolbar badge. */
export function showOverlay(
  tabId: number,
  request: OverlayRequest | Promise<OverlayRequest>,
): Promise<boolean> {
  return transport.show(tabId, async () => {
    const [resolved, appearance] = await Promise.all([
      request,
      overlayAppearance(),
    ]);
    return { request: resolved, appearance };
  });
}

/** Clears toasts before a screenshot so Pond's own UI isn't in the image. */
export async function hideOverlay(tabId: number): Promise<void> {
  const hidden = await transport.enqueue(tabId, () =>
    sendOverlayMessage(
      "show",
      { request: { view: "clear" }, appearance: { theme: null, mode: null } },
      tabId,
    ).catch(() => false),
  );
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
  if (tabId !== undefined) {
    const shown = await transport.show(tabId, async () => {
      const { confirmations } = await getSettings();
      if (!confirmations) return null;
      return {
        request: { view: "toast", toast },
        appearance: await overlayAppearance(),
      };
    });
    if (shown) return;
  }
  flashBadge(tabId, toast.status);
}
