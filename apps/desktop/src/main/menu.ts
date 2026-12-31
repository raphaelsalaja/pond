import type { BrowserWindow } from "electron";
import type { RecentMenuEntry } from "../shared/constants";
import type { ShortcutPreferences } from "../shared/shortcuts";
import { applyAppMenu } from "./app-menu";
import { subscribePrefs } from "./core/prefs";
import { disableMenuActionImages } from "./lib/menu-action-images";

interface AppMenuDeps {
  focusedOrMain: () => BrowserWindow | null;
  openLibraryInNewWindow: () => void;
  openLibraryWindow: () => Promise<void>;
  shortcuts: ShortcutPreferences;
}

const RECENTS_MENU_CAP = 12;

let activeDeps: AppMenuDeps | null = null;
let recentEntries: Array<RecentMenuEntry> = [];
let unsubscribePrefs: (() => void) | undefined;

/** Every Save you open changes the recents, so the menu waits until you stop before it is built again. */
const RECENTS_SETTLE_MS = 400;

let recentsTimer: NodeJS.Timeout | undefined;

function sameEntries(
  left: ReadonlyArray<RecentMenuEntry>,
  right: ReadonlyArray<RecentMenuEntry>,
): boolean {
  return (
    left.length === right.length &&
    left.every(
      ({ id, title }, at) => id === right[at]?.id && title === right[at].title,
    )
  );
}

/** The window sends these again whenever any Save changes, so an unchanged list leaves the menu alone. */
export function setMenuRecents(entries: Array<RecentMenuEntry>): void {
  const next = entries.slice(0, RECENTS_MENU_CAP);
  if (sameEntries(next, recentEntries)) return;
  recentEntries = next;
  clearTimeout(recentsTimer);
  recentsTimer = setTimeout(() => {
    if (activeDeps) buildAndSetMenu(activeDeps);
  }, RECENTS_SETTLE_MS);
}

export function installAppMenu(deps: AppMenuDeps): void {
  disableMenuActionImages();
  activeDeps = deps;
  unsubscribePrefs?.();
  let menuKey = JSON.stringify(deps.shortcuts);
  unsubscribePrefs = subscribePrefs((prefs) => {
    if (!activeDeps) return;
    const nextKey = JSON.stringify(prefs.shortcuts);
    if (nextKey === menuKey) return;
    menuKey = nextKey;
    activeDeps = {
      ...activeDeps,
      shortcuts: prefs.shortcuts,
    };
    buildAndSetMenu(activeDeps);
  });
  buildAndSetMenu(deps);
}

/** Builds the menu again with the current labels, such as after the interface language changes. */
export function rebuildAppMenu(): void {
  if (activeDeps) buildAndSetMenu(activeDeps);
}

function buildAndSetMenu(deps: AppMenuDeps): void {
  applyAppMenu(deps, recentEntries);
}
