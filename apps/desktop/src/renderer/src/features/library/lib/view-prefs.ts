import {
  readLibraryStored,
  writeLibraryStored,
} from "@/shared/lib/library-scope";

type ViewPrefKey =
  | "seed"
  | "view"
  | "sort"
  | "dir"
  | "inspector"
  | "sidebar"
  | "filters"
  | "filterRules"
  | "filterFields"
  | "filterOverlays"
  | "filterLayout"
  | "subfolders";

const STORAGE_KEYS = {
  seed: "pond.randomSeed",
  view: "pond.view",
  sort: "pond.sort",
  dir: "pond.dir",
  inspector: "pond.inspector",
  sidebar: "pond.sidebar",
  filters: "pond.filters",
  filterRules: "pond.filterRules",
  filterFields: "pond.filterFields",
  filterOverlays: "pond.filterOverlays",
  filterLayout: "pond.filterLayout",
  subfolders: "pond.subfolders",
} satisfies Record<ViewPrefKey, string>;

/** A filter names Tags and Folders of one Library, so each Library's window keeps its own. */
const LIBRARY_KEYS: ReadonlySet<ViewPrefKey> = new Set([
  "filters",
  "filterRules",
]);

export function readViewPref(key: ViewPrefKey): string | null {
  if (!globalThis.window) return null;
  try {
    return LIBRARY_KEYS.has(key)
      ? readLibraryStored(STORAGE_KEYS[key])
      : window.localStorage.getItem(STORAGE_KEYS[key]);
  } catch {
    return null;
  }
}

export function writeViewPref(key: ViewPrefKey, value: string): void {
  if (!globalThis.window) return;
  try {
    if (LIBRARY_KEYS.has(key)) writeLibraryStored(STORAGE_KEYS[key], value);
    else window.localStorage.setItem(STORAGE_KEYS[key], value);
  } catch {
    /** Storage can be full or blocked; the in-memory state still applies. */
  }
}

/**
 * Removes the value a Library setting had before it was kept per Library. Once one Library
 * has taken it, the next Library to open must not be handed the same value again.
 */
export function dropSharedViewPref(key: ViewPrefKey): void {
  if (!globalThis.window || !LIBRARY_KEYS.has(key)) return;
  try {
    window.localStorage.removeItem(STORAGE_KEYS[key]);
  } catch {
    /** Storage can be blocked; the Library's own value is already written. */
  }
}

export type LayoutValue = "waterfall" | "grid" | "justified" | "list";

const LAYOUT_CYCLE: ReadonlyArray<LayoutValue> = [
  "waterfall",
  "grid",
  "justified",
  "list",
];

export function isLayoutValue(value: string): value is LayoutValue {
  return LAYOUT_CYCLE.some((layout) => layout === value);
}

export function nextLayout(current: LayoutValue): LayoutValue {
  const idx = LAYOUT_CYCLE.indexOf(current);
  return LAYOUT_CYCLE[(idx + 1) % LAYOUT_CYCLE.length] ?? "waterfall";
}
