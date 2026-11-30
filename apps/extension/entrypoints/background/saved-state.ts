import { saveLookupSchema } from "@pond/schema/native";
import { nativeCall } from "@/utils/native";

export type SaveLookupResult =
  | { state: "saved"; id: string }
  | { state: "unsaved" }
  /** Pond is closed, unreachable, or too old to answer. */
  | { state: "unknown" };

/** Asks Pond whether a URL is already a Save. Pond normalizes it the way a save would. */
export async function lookupSave(url: string): Promise<SaveLookupResult> {
  const response = await nativeCall({ type: "saves.lookup", url });
  if (!response.ok) return { state: "unknown" };
  const lookup = saveLookupSchema.safeParse(response.data);
  if (!lookup.success) return { state: "unknown" };
  return lookup.data.id === null
    ? { state: "unsaved" }
    : { state: "saved", id: lookup.data.id };
}

/** A Save can be added or trashed in Pond, so an answer is reused only this long. */
const FRESH_MS = 60_000;
/** Every native call starts a host process, so a closed Pond isn't asked again for this long. */
const QUIET_MS = 60_000;
const MAX_URLS = 200;

export interface SavedStateDeps {
  lookup: (url: string) => Promise<SaveLookupResult>;
  paint: (tabId: number, saved: boolean) => void;
  now?: () => number;
}

export interface SavedState {
  /** Paints the tab for its URL, asking Pond only when no fresh answer is cached. */
  refresh(
    tabId: number,
    url: string | undefined,
    options?: { force?: boolean },
  ): Promise<void>;
  forget(tabId: number): void;
}

/** Pond drops the fragment before it matches a Save, so `#section` links share one answer. */
function lookupKey(url: string | undefined): string | null {
  if (!url || !/^https?:\/\//i.test(url)) return null;
  try {
    const parsed = new URL(url);
    parsed.hash = "";
    return parsed.toString();
  } catch {
    return null;
  }
}

export function createSavedState(deps: SavedStateDeps): SavedState {
  const now = deps.now ?? Date.now;
  const answers = new Map<string, { saved: boolean; at: number }>();
  const pending = new Map<string, Promise<boolean | null>>();
  const tabKeys = new Map<number, string>();
  let quietUntil = 0;

  const remember = (key: string, saved: boolean) => {
    answers.delete(key);
    answers.set(key, { saved, at: now() });
    if (answers.size > MAX_URLS) {
      const oldest = answers.keys().next();
      if (!oldest.done) answers.delete(oldest.value);
    }
  };

  const ask = (key: string): Promise<boolean | null> =>
    deps.lookup(key).then(
      (result) => {
        if (result.state === "unknown") {
          quietUntil = now() + QUIET_MS;
          return null;
        }
        quietUntil = 0;
        const saved = result.state === "saved";
        remember(key, saved);
        return saved;
      },
      () => null,
    );

  const resolve = (key: string, force: boolean): Promise<boolean | null> => {
    /** A forced ask follows a save, so it can't reuse a lookup that began before the Save existed. */
    if (force) return ask(key);
    const cached = answers.get(key);
    if (cached && now() - cached.at < FRESH_MS) {
      return Promise.resolve(cached.saved);
    }
    if (now() < quietUntil) return Promise.resolve(cached?.saved ?? null);
    const inFlight = pending.get(key);
    if (inFlight) return inFlight;
    const next = ask(key).finally(() => pending.delete(key));
    pending.set(key, next);
    return next;
  };

  return {
    async refresh(tabId, url, options) {
      const key = lookupKey(url);
      if (!key) {
        tabKeys.delete(tabId);
        deps.paint(tabId, false);
        return;
      }
      tabKeys.set(tabId, key);
      const saved = await resolve(key, options?.force === true);
      /** The tab moved on while Pond answered, so this answer is for a page it no longer shows. */
      if (tabKeys.get(tabId) !== key) return;
      deps.paint(tabId, saved === true);
    },
    forget(tabId) {
      tabKeys.delete(tabId);
    },
  };
}

/** The saved state is cosmetic, and a tab can close before Pond answers. */
function ignoreClosedTab() {}

/** Keeps the toolbar icon on each active tab showing whether its page is already a Save. */
export function startSavedState(input: {
  paint: (tabId: number, saved: boolean) => void;
  forgetTab: (tabId: number) => void;
  onTabSaved: (listener: (tabId: number) => void) => void;
}): void {
  const state = createSavedState({ lookup: lookupSave, paint: input.paint });
  const refreshTab = (tabId: number, force: boolean) =>
    browser.tabs
      .get(tabId)
      .then((tab) => state.refresh(tabId, tab.url, { force }))
      .catch(ignoreClosedTab);

  browser.tabs.onActivated.addListener(({ tabId }) => {
    void refreshTab(tabId, false);
  });
  /** Background tabs are asked when you switch to them, so loading many tabs doesn't flood Pond. */
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (!tab.active) return;
    if (change.url === undefined && change.status !== "complete") return;
    void state.refresh(tabId, tab.url);
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    state.forget(tabId);
    input.forgetTab(tabId);
  });
  input.onTabSaved((tabId) => {
    void refreshTab(tabId, true);
  });

  void browser.tabs
    .query({ active: true })
    .then((tabs) => {
      for (const tab of tabs) {
        if (tab.id !== undefined) void state.refresh(tab.id, tab.url);
      }
    })
    .catch(ignoreClosedTab);
}
