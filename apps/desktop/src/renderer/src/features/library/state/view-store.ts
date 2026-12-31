import type { SavedView } from "@pond/schema/db";
import { PredicateSchema } from "@pond/schema/filters";
import { FIELD_IDS } from "@pond/schema/filters/meta";
import type { FieldId, Predicate, Query } from "@pond/schema/filters/types";
import { EMPTY_QUERY } from "@pond/schema/filters/types";
import { useSelector } from "@tanstack/react-store";
import { Store } from "@tanstack/store";
import { dequal } from "dequal/lite";
import { useMemo } from "react";
import { z } from "zod";
import type { SortDir } from "@/features/library/hooks/use-filtered-saves";
import {
  canSearchAllSaves,
  searchViewKey,
} from "@/features/library/lib/search-view";
import type {
  SearchScope,
  SearchView,
} from "@/features/library/lib/search-view";
import { combineQueries } from "@/features/library/lib/smart-folders";
import {
  dropSharedViewPref,
  isLayoutValue,
  nextLayout,
  readViewPref,
  writeViewPref,
} from "@/features/library/lib/view-prefs";
import type { LayoutValue } from "@/features/library/lib/view-prefs";
import {
  clampZoom,
  ZOOM_DEFAULT,
  ZOOM_STORAGE_KEY,
} from "@/features/library/lib/zoom";
import {
  defaultPredicateFor,
  predicateIsActive,
} from "@/features/search/query";
import { destinationControls } from "@/shared/lib/library-nav";
import { notify } from "@/shared/lib/toast";
import { getPrefsSnapshot } from "@/shared/state/prefs";
import {
  saveFolderPresentation,
  sharedViewSettings,
} from "./folder-presentation";
import type {
  FolderPresentation,
  FolderViewSettings,
} from "./folder-presentation";
import { getLibraryNav } from "./library-chrome";

export type Combinator = "and" | "or";

export interface Sort {
  key: string;
  dir: SortDir;
}

function deriveQuery(
  rows: Array<Predicate>,
  combinator: Combinator,
  previous: Query = EMPTY_QUERY,
): Query {
  return {
    ...previous,
    combinator,
    rules: [
      ...rows.filter(predicateIsActive),
      ...previous.rules.filter((clause) => "rules" in clause),
    ],
  };
}

function applyZoomVar(zoom: number): void {
  if (!globalThis.document) return;
  document.documentElement.style.setProperty("--grid-min", `${zoom}px`);
}

export type VisualProbe =
  | { kind: "saveId"; id: string; label: string }
  | { kind: "vector"; model: string; values: Array<number>; label: string };

interface ViewStoreState {
  q: string;
  searchInput: string;
  /** Widening holds for the view it was chosen in; every other view searches itself. */
  searchAllView: string | null;
  rows: Array<Predicate>;
  combinator: Combinator;
  query: Query;
  inheritedQuery: Query;
  presentationFolderId: string | null;
  randomSeed: string;
  layout: LayoutValue;
  /** The folder or saved-view presentation, else the global pref; `urlSort` wins over it. */
  sortKey: string;
  sortDir: SortDir;
  urlSort: Sort | null;
  zoom: number;
  capture: boolean;
  activeViewId: string | null;
  includeSubfolders: boolean;
  semanticQuery: string | null;
  visualProbe: VisualProbe | null;
}

const PersistedFilters = z.object({
  rows: z.array(PredicateSchema),
  combinator: z.enum(["and", "or"]),
  semanticQuery: z.string().nullable(),
});

type PersistedFilters = z.infer<typeof PersistedFilters>;

function readPersistedFilters(): PersistedFilters {
  const empty: PersistedFilters = {
    rows: [],
    combinator: "and",
    semanticQuery: null,
  };
  const raw = readViewPref("filterRules");
  if (!raw) return empty;
  try {
    const parsed = PersistedFilters.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : empty;
  } catch {
    return empty;
  }
}

/** Filters now live in the URL; builds that kept them in a pref hand them over once, on the first launch. */
export function takeLegacyFilters(): PersistedFilters | null {
  const legacy = readPersistedFilters();
  if (!readViewPref("filterRules")) return null;
  writeViewPref("filterRules", "");
  /** Taken by this Library, they are gone for the others: their Tags and Folders are not this one's. */
  dropSharedViewPref("filterRules");
  return legacy.rows.length > 0 || legacy.semanticQuery ? legacy : null;
}

export function initialViewState(): ViewStoreState {
  return {
    q: "",
    searchInput: "",
    searchAllView: null,
    rows: [],
    combinator: "and",
    query: EMPTY_QUERY,
    inheritedQuery: EMPTY_QUERY,
    presentationFolderId: null,
    ...sharedViewSettings(),
    urlSort: null,
    capture: false,
    activeViewId: null,
    semanticQuery: null,
    visualProbe: null,
  };
}

const store = new Store<ViewStoreState>(initialViewState());

applyZoomVar(store.state.zoom);

export function useViewStore(): ViewStoreState {
  return useSelector(store, (s) => s);
}

export function getViewState(): ViewStoreState {
  return store.state;
}

export function subscribeViewStore(listener: () => void): () => void {
  const subscription = store.subscribe(listener);
  return () => subscription.unsubscribe();
}

export function currentSort(state: ViewStoreState = store.state): Sort {
  return state.urlSort ?? { key: state.sortKey, dir: state.sortDir };
}

/** What the URL says about the grid, applied by `view-url` when the location changes. */
export interface LocationView {
  q: string;
  query: Query;
  semanticQuery: string | null;
  searchAllView: string | null;
  urlSort: Sort | null;
}

export function applyLocationView(next: LocationView, fresh: boolean): void {
  const rows = next.query.rules.filter(
    (clause): clause is Predicate => !("rules" in clause),
  );
  store.setState((s) => ({
    ...s,
    q: next.q,
    searchInput: s.q === next.q && !fresh ? s.searchInput : next.q,
    rows,
    combinator: next.query.combinator === "or" ? "or" : "and",
    query: next.query,
    semanticQuery: next.semanticQuery,
    searchAllView: next.searchAllView,
    urlSort: next.urlSort,
    visualProbe: fresh ? null : s.visualProbe,
  }));
}

/** Leaving `/views/$viewId` drops the view's identity and the rules it inherits. */
export function clearSavedView(): void {
  store.setState((s) =>
    s.activeViewId === null && s.inheritedQuery === EMPTY_QUERY
      ? s
      : { ...s, activeViewId: null, inheritedQuery: EMPTY_QUERY },
  );
}

export function useFilterQuery(): Query {
  return useSelector(store, (s) => s.query);
}

export function useEffectiveFilterQuery(): Query {
  const query = useFilterQuery();
  const inheritedQuery = useSelector(store, (s) => s.inheritedQuery);
  return useMemo(
    () => combineQueries([inheritedQuery, query]),
    [inheritedQuery, query],
  );
}

export function setInheritedQuery(inheritedQuery: Query): void {
  store.setState((s) => ({ ...s, inheritedQuery }));
}

export function hasActiveSearch(s: ViewStoreState = store.state): boolean {
  return Boolean(
    s.q.trim() ||
    s.query.rules.length ||
    s.inheritedQuery.rules.length ||
    s.semanticQuery ||
    s.visualProbe,
  );
}

export function useHasActiveSearch(): boolean {
  return useSelector(store, hasActiveSearch);
}

export function useLayout(): LayoutValue {
  return useSelector(store, (s) => s.layout);
}

export function useActiveViewId(): string | null {
  return useSelector(store, (s) => s.activeViewId);
}

export function useSearchText(): string {
  return useSelector(store, (s) => s.q);
}

export function useSearchInput(): string {
  return useSelector(store, (s) => s.searchInput);
}

export function useSearchScope(view: SearchView): SearchScope {
  const key = searchViewKey(view);
  return useSelector(store, (s) =>
    s.searchAllView === key ? "all" : "current",
  );
}

export function searchAllSaves(view: SearchView): void {
  if (!canSearchAllSaves(view)) return;
  const searchAllView = searchViewKey(view);
  store.setState((state) =>
    state.searchAllView === searchAllView ? state : { ...state, searchAllView },
  );
}

export function searchCurrentView(): void {
  store.setState((state) =>
    state.searchAllView === null ? state : { ...state, searchAllView: null },
  );
}

export function useSortKey(): string {
  return useSelector(store, (s) => currentSort(s).key);
}

export function useSortDir(): SortDir {
  return useSelector(store, (s) => currentSort(s).dir);
}
function _setSearchText(q: string): void {
  store.setState((s) => (s.q === q ? s : { ...s, q }));
}
export function setQuery(query: Query): void {
  store.setState((s) => {
    const rows = query.rules.filter((c): c is Predicate => !("rules" in c));
    const combinator: Combinator = query.combinator === "or" ? "or" : "and";
    return {
      ...s,
      rows,
      combinator,
      query: deriveQuery(rows, combinator, query),
    };
  });
}

export function setSearchInput(
  predicates: Array<Predicate>,
  q: string,
  verbatim?: string,
): void {
  store.setState((s) => ({
    ...s,
    q,
    searchInput: verbatim ?? "",
    rows: predicates,
    combinator: "and",
    query: deriveQuery(predicates, "and", s.query),
  }));
}

export function updateLocalFilters(rows: Array<Predicate>): void {
  store.setState((s) => ({
    ...s,
    searchInput: s.q,
    rows,
    query: deriveQuery(rows, s.combinator, s.query),
  }));
}

export function setSearchDraft(raw: string): void {
  store.setState((state) =>
    state.q === raw && state.searchInput === raw
      ? state
      : { ...state, q: raw, searchInput: raw },
  );
}

export function resetFilters(): void {
  store.setState((s) => ({
    ...s,
    q: "",
    searchInput: "",
    searchAllView: null,
    rows: [],
    query: EMPTY_QUERY,
    combinator: "and",
    semanticQuery: null,
    visualProbe: null,
  }));
}

export function setSemanticQuery(semanticQuery: string | null): void {
  const next = semanticQuery?.trim() || null;
  store.setState((s) =>
    s.semanticQuery === next ? s : { ...s, semanticQuery: next },
  );
}

export function setVisualProbe(visualProbe: VisualProbe | null): void {
  store.setState((s) => ({ ...s, visualProbe }));
}

export function useSemanticQuery(): string | null {
  return useSelector(store, (s) => s.semanticQuery);
}

export function useVisualProbe(): VisualProbe | null {
  return useSelector(store, (s) => s.visualProbe);
}

export function getOverlays() {
  const probe = store.state.visualProbe;
  return {
    semanticQuery: store.state.semanticQuery,
    visualSaveId: probe?.kind === "saveId" ? probe.id : null,
  };
}

export function setIncludeSubfolders(include: boolean): void {
  if (!destinationControls(getLibraryNav()).subfolders) return;
  if (!store.state.presentationFolderId) {
    writeViewPref("subfolders", include ? "1" : "0");
  }
  store.setState((s) => ({ ...s, includeSubfolders: include }));
  persistPresentation({ includeSubfolders: include });
}

export function useIncludeSubfolders(): boolean {
  return useSelector(store, (s) => s.includeSubfolders);
}

export function applySavedView(view: {
  id: string;
  query: Query;
  kind?: SavedView["kind"];
  inheritedQuery?: Query;
  sortKey?: string;
  sortDir?: string;
  layout?: string | null;
}): void {
  const rows = view.query.rules.filter(
    (clause): clause is Predicate => !("rules" in clause),
  );
  const combinator: Combinator = view.query.combinator === "or" ? "or" : "and";
  const restoresPresentation = !view.kind || view.kind === "saved_view";
  store.setState((s) => ({
    ...s,
    q: "",
    searchInput: "",
    searchAllView: null,
    semanticQuery: null,
    visualProbe: null,
    rows,
    combinator,
    query: view.query,
    inheritedQuery: view.inheritedQuery ?? EMPTY_QUERY,
    activeViewId: view.id,
    sortKey: restoresPresentation ? (view.sortKey ?? s.sortKey) : s.sortKey,
    sortDir:
      restoresPresentation &&
      (view.sortDir === "asc" || view.sortDir === "desc")
        ? view.sortDir
        : s.sortDir,
    layout:
      restoresPresentation && view.layout && isLayoutValue(view.layout)
        ? view.layout
        : s.layout,
  }));
}

export function addCondition(field?: FieldId): void {
  const next = field ?? FIELD_IDS[0];
  if (!next) return;
  store.setState((s) => {
    const rows = [...s.rows, defaultPredicateFor(next)];
    return { ...s, rows, query: deriveQuery(rows, s.combinator, s.query) };
  });
}

export function updateRow(idx: number, next: Predicate | null): void {
  store.setState((s) => {
    if (idx < 0 || idx >= s.rows.length) return s;
    const rows = [...s.rows];
    if (next === null) rows.splice(idx, 1);
    else rows[idx] = next;
    return { ...s, rows, query: deriveQuery(rows, s.combinator, s.query) };
  });
}

export function removeRow(idx: number): void {
  updateRow(idx, null);
}

export function reorderRows(from: number, to: number): void {
  store.setState((s) => {
    if (
      from === to ||
      from < 0 ||
      to < 0 ||
      from >= s.rows.length ||
      to >= s.rows.length
    ) {
      return s;
    }
    const rows = [...s.rows];
    const [moved] = rows.splice(from, 1);
    if (!moved) return s;
    rows.splice(to, 0, moved);
    return { ...s, rows, query: deriveQuery(rows, s.combinator, s.query) };
  });
}

export function setCombinator(combinator: Combinator): void {
  store.setState((s) =>
    s.combinator === combinator
      ? s
      : { ...s, combinator, query: deriveQuery(s.rows, combinator, s.query) },
  );
}

function viewSettingsOf(settings: FolderViewSettings): FolderViewSettings {
  return {
    layout: settings.layout,
    sortKey: settings.sortKey,
    sortDir: settings.sortDir,
    zoom: clampZoom(settings.zoom),
    includeSubfolders: settings.includeSubfolders,
    randomSeed: settings.randomSeed,
  };
}

/** Writes still on their way to main. Until they land, stored settings are older than the view. */
let pendingWrites = 0;

function persistPresentation(changed: Partial<FolderViewSettings>): void {
  const id = store.state.presentationFolderId;
  if (!id) return;
  pendingWrites += 1;
  void saveFolderPresentation(id, changed)
    .then(
      () => true,
      () => {
        notify({
          id: "folder-view-save",
          title: "Couldn't save folder view settings",
        });
        return false;
      },
    )
    .then((saved) => {
      pendingWrites -= 1;
      const open = store.state.presentationFolderId;
      const stored = open ? getPrefsSnapshot()?.folderViews[open] : undefined;
      if (saved && stored) followFolderPresentation(stored);
    });
}

/** Shows settings the open folder got elsewhere, such as on another Mac. */
function followFolderPresentation(presentation: FolderPresentation): void {
  if (pendingWrites > 0) return;
  const next = viewSettingsOf(presentation);
  if (dequal(viewSettingsOf(store.state), next)) return;
  applyZoomVar(next.zoom);
  store.setState((state) => ({ ...state, ...next }));
}

export function activateFolderPresentation(
  id: string | null,
  presentation?: FolderPresentation,
): void {
  if (store.state.presentationFolderId === id) {
    if (id !== null && presentation) followFolderPresentation(presentation);
    return;
  }
  if (id === null && store.state.activeViewId) {
    store.setState((state) => ({ ...state, presentationFolderId: null }));
    return;
  }
  const settings = viewSettingsOf(presentation ?? sharedViewSettings());
  applyZoomVar(settings.zoom);
  store.setState((state) => ({
    ...state,
    ...settings,
    presentationFolderId: id,
  }));
}
export function useRandomSeed(): string {
  return useSelector(store, (state) => state.randomSeed);
}

export function reseedRandomSort(): void {
  const randomSeed = crypto.randomUUID();
  if (!store.state.presentationFolderId) writeViewPref("seed", randomSeed);
  store.setState((state) => ({ ...state, randomSeed }));
  persistPresentation({ randomSeed });
}

export function setLayout(layout: LayoutValue): void {
  if (!store.state.presentationFolderId) writeViewPref("view", layout);
  store.setState((s) => ({ ...s, layout }));
  persistPresentation({ layout });
}

export function cycleLayout(): void {
  setLayout(nextLayout(store.state.layout));
}

export function setSort(next: { key: string; dir: SortDir }): void {
  if (!destinationControls(getLibraryNav()).sort) return;
  if (!store.state.presentationFolderId) {
    writeViewPref("sort", next.key);
    writeViewPref("dir", next.dir);
  }
  store.setState((s) => ({
    ...s,
    sortKey: next.key,
    sortDir: next.dir,
    urlSort: null,
  }));
  persistPresentation({ sortKey: next.key, sortDir: next.dir });
}

/** Leaves the sort a link brought, for the one the open view keeps. */
export function clearUrlSort(): void {
  store.setState((s) => (s.urlSort ? { ...s, urlSort: null } : s));
}

const SORT_KEY_CYCLE: ReadonlyArray<string> = [
  "savedAt",
  "createdAt",
  "editedAt",
  "publishedAt",
  "title",
  "type",
  "creator",
  "source",
  "tagName",
  "tagCount",
  "duration",
  "width",
  "height",
  "dimensions",
  "aspectRatio",
  "fileSize",
  "fileCount",
  "rating",
];

export function toggleSortDir(): void {
  const { key, dir } = currentSort();
  if (key === "manual") return;
  setSort({ key, dir: dir === "asc" ? "desc" : "asc" });
}

export function cycleSortKey(): void {
  const { key, dir } = currentSort();
  const idx = SORT_KEY_CYCLE.indexOf(key);
  const next =
    SORT_KEY_CYCLE[(idx < 0 ? 0 : idx + 1) % SORT_KEY_CYCLE.length] ??
    "savedAt";
  setSort({ key: next, dir });
}

export function adjustZoom(delta: number): void {
  setZoom(store.state.zoom + delta);
}

export function setZoom(zoom: number): void {
  const clamped = clampZoom(zoom);
  if (globalThis.window && !store.state.presentationFolderId) {
    try {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(clamped));
    } catch {
      /** Storage can be full or blocked; the in-memory state still applies. */
    }
  }
  applyZoomVar(clamped);
  store.setState((s) => ({ ...s, zoom: clamped }));
  persistPresentation({ zoom: clamped });
}

export function restoreDefaults(): void {
  if (!store.state.presentationFolderId) {
    writeViewPref("view", "waterfall");
    writeViewPref("sort", "savedAt");
    writeViewPref("dir", "desc");
  }
  if (globalThis.window && !store.state.presentationFolderId) {
    try {
      window.localStorage.setItem(ZOOM_STORAGE_KEY, String(ZOOM_DEFAULT));
    } catch {
      /** Storage can be full or blocked; the in-memory state still applies. */
    }
  }
  applyZoomVar(ZOOM_DEFAULT);
  store.setState((s) => ({
    ...s,
    rows: [],
    combinator: "and",
    query: EMPTY_QUERY,
    inheritedQuery: EMPTY_QUERY,
    activeViewId: null,
    q: "",
    searchInput: "",
    searchAllView: null,
    layout: "waterfall",
    sortKey: "savedAt",
    sortDir: "desc",
    urlSort: null,
    zoom: ZOOM_DEFAULT,
    semanticQuery: null,
    visualProbe: null,
  }));
  persistPresentation({
    layout: "waterfall",
    sortKey: "savedAt",
    sortDir: "desc",
    zoom: ZOOM_DEFAULT,
  });
}

function _openCapture(): void {
  store.setState((s) => (s.capture ? s : { ...s, capture: true }));
}
