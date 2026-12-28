import type { CaptureStatus } from "@/utils/outcome";

/** The badge is drawn by the browser outside Pond's theme, so it carries its own colors. */
const BADGES = {
  saved: { text: "✓", color: "#1f9d55" },
  duplicate: { text: "✓", color: "#1f9d55" },
  queued: { text: "✓", color: "#dd9b00" },
  failed: { text: "!", color: "#cc3333" },
  offline: { text: "!", color: "#dd9b00" },
} satisfies Record<
  Exclude<CaptureStatus, "sending">,
  { text: string; color: string }
>;
const BADGE_TEXT = "#ffffff";
const FLASH_MS = 2000;
const SAVED_TITLE = "Already saved";

/** Tabs whose page is already a Save, so a flash ends on the check instead of a blank badge. */
const savedTabs = new Set<number>();
const flashing = new Map<number | undefined, ReturnType<typeof setTimeout>>();
let baseTitle = "Pond";

/** The badge is cosmetic, and setting one fails once its tab has closed. */
function ignoreBadgeFailure() {}

function paintBadge(
  tabId: number | undefined,
  badge: { text: string; color: string },
) {
  if (!browser.action) return;
  const { text, color } = badge;
  void browser.action
    .setBadgeBackgroundColor(tabId === undefined ? { color } : { color, tabId })
    .catch(ignoreBadgeFailure);
  /** Without a text color the browser picks one by contrast and draws the check black on green. */
  void browser.action
    .setBadgeTextColor?.(
      tabId === undefined
        ? { color: BADGE_TEXT }
        : { color: BADGE_TEXT, tabId },
    )
    ?.catch(ignoreBadgeFailure);
  void browser.action
    .setBadgeText(tabId === undefined ? { text } : { text, tabId })
    .catch(ignoreBadgeFailure);
}

function tabTitle(tabId: number): string {
  return savedTabs.has(tabId) ? `${baseTitle}: ${SAVED_TITLE}` : baseTitle;
}

/** What the tab shows when nothing is flashing: the check when its page is a Save, otherwise nothing. */
function paintResting(tabId: number | undefined) {
  if (!browser.action) return;
  if (tabId !== undefined && savedTabs.has(tabId)) {
    paintBadge(tabId, BADGES.saved);
    return;
  }
  void browser.action
    .setBadgeText(tabId === undefined ? { text: "" } : { text: "", tabId })
    .catch(ignoreBadgeFailure);
}

export function flashBadge(tabId: number | undefined, status: CaptureStatus) {
  if (!browser.action || status === "sending") return;
  paintBadge(tabId, BADGES[status]);
  clearTimeout(flashing.get(tabId));
  flashing.set(
    tabId,
    setTimeout(() => {
      flashing.delete(tabId);
      paintResting(tabId);
    }, FLASH_MS),
  );
}

/** Marks the toolbar icon on this tab while its page is already in the Library. */
export function showSavedBadge(tabId: number, saved: boolean): void {
  if (!browser.action) return;
  /** Browsers may reset a tab's badge when it navigates, so this paints even when nothing changed. */
  if (saved) savedTabs.add(tabId);
  else savedTabs.delete(tabId);
  if (!flashing.has(tabId)) paintResting(tabId);
  void browser.action
    .setTitle({ title: tabTitle(tabId), tabId })
    .catch(ignoreBadgeFailure);
}

export function forgetBadgeTab(tabId: number): void {
  savedTabs.delete(tabId);
}

/** Sets the toolbar name, keeping the saved note on tabs that carry one. */
export async function setToolbarTitle(title: string): Promise<void> {
  if (!browser.action) return;
  baseTitle = title;
  await browser.action.setTitle({ title }).catch(ignoreBadgeFailure);
  for (const tabId of savedTabs) {
    void browser.action
      .setTitle({ title: tabTitle(tabId), tabId })
      .catch(ignoreBadgeFailure);
  }
}

export function clearBadge(): void {
  if (!browser.action) {
    return;
  }
  browser.action.setBadgeText({ text: "" }).catch(ignoreBadgeFailure);
}
