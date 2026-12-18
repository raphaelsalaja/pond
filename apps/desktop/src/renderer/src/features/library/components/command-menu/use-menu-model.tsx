import { IconFolder, IconLayers, IconMagnifier } from "@pond/icons";
import { messages } from "@shared/i18n";
import { useMemo } from "react";
import { selectLibraryNav } from "@/features/library/components/folder-sidebar/navigation";
import { useFolders } from "@/features/library/state/folders";
import { libraryHeader } from "@/features/library/state/library-header";
import {
  savedViews,
  useSavedViews,
} from "@/features/library/state/saved-views";
import {
  searchCurrentView,
  setSearchInput,
} from "@/features/library/state/view-store";
import { useRecents } from "@/features/saves";
import { useOpenSaveId } from "@/features/saves/navigation";
import type { Save } from "@/features/saves/types";
import type { SaveLookup } from "@/features/search";
import { getAppHistory, getAppRouter } from "@/shared/lib/app-router";
import { COMMANDS } from "./commands";
import { useContextEntries } from "./context-entries";
import { buildModel, rankEntries } from "./rank";
import { saveActions } from "./save-actions";
import { SaveThumb } from "./save-thumb";
import { MIN_SCORE } from "./score";
import { saveDetail, saveLabel } from "./search";
import type { MenuEntry, MenuPage } from "./types";
import { useSavesById } from "./use-saves-by-id";
import { useViewLookup } from "./use-view-lookup";
import { useViewScope } from "./use-view-scope";
import type { ViewScope } from "./use-view-scope";

const t = messages("commandMenu");

const RECENT_LIMIT = 5;
const ROOT_LIMITS = { [t("foldersHeading")]: 5, [t("savedViewsHeading")]: 5 };
const PAGE_LIMITS = { "": 50 };
const KEYWORD_SAVE_WEIGHT = 0.95;
/** Lifts Saves from the view you're on above equally good matches elsewhere in the Library. */
const IN_VIEW_BOOST = 0.04;
const SEARCHING = { label: t("searchingStatus"), busy: true };
const NO_RESULTS = { label: t("noResultsStatus"), busy: false };

const VIEWS_PAGE: MenuPage = {
  kind: "views",
  key: "views",
  title: t("applySavedViewLabel"),
};

const COMMAND_ENTRIES: ReadonlyArray<MenuEntry> = COMMANDS.map((command) => {
  const Icon = command.icon;
  return {
    id: `command:${command.id}`,
    group: command.group,
    label: command.label,
    keywords: [command.detail, command.keywords].filter(Boolean).join(" "),
    icon: <Icon aria-hidden />,
    shortcut: command.shortcut,
    run: command.run,
  };
});

const APPLY_VIEW_ENTRY: MenuEntry = {
  id: "command:apply-saved-view",
  group: t("navigateHeading"),
  label: t("applySavedViewLabel"),
  keywords: "smart folder filter",
  icon: <IconLayers aria-hidden />,
  page: () => VIEWS_PAGE,
};

function saveEntry(
  save: Save,
  options: {
    id: string;
    group: string;
    floor?: number;
    weight?: number;
    openId: string | null;
    onOpenSave: (id: string) => void;
  },
): MenuEntry {
  return {
    id: options.id,
    group: options.group,
    label: saveLabel(save),
    tall: true,
    noun: t("saveNoun"),
    detail: saveDetail(save),
    icon: <SaveThumb save={save} />,
    scoreFloor: options.floor,
    scoreWeight: options.weight,
    actions: () => saveActions(save, options),
    run: () => options.onOpenSave(save.id),
  };
}

function searchLibraryEntry(query: string, scope: ViewScope | null): MenuEntry {
  return {
    id: "search:library",
    group: t("searchHeading"),
    label: scope
      ? t("searchScopeLabel", { name: scope.name })
      : t("searchLibraryLabel"),
    detail: query,
    icon: <IconMagnifier aria-hidden />,
    run: () => {
      if (scope) {
        searchCurrentView();
        setSearchInput([], query, query);
      } else {
        const router = getAppRouter();
        const history = getAppHistory();
        if (router && history) {
          history.push(`/${router.options.stringifySearch({ q: query })}`);
        }
      }
      libraryHeader.focusSearch();
    },
  };
}

interface ModelInput {
  pathname: string;
  query: string;
  page: MenuPage | null;
  lookup: SaveLookup;
  onOpenSave: (id: string) => void;
}

/** Ranks everything the menu can show for one query, so every group updates in the same render. */
export function useMenuModel({
  pathname,
  query,
  page,
  lookup,
  onOpenSave,
}: ModelInput) {
  const folderRows = useFolders();
  const views = useSavedViews();
  const recents = useRecents();
  const contextEntries = useContextEntries(pathname, Boolean(query));
  const openId = useOpenSaveId();
  const scope = useViewScope(pathname);
  const viewLookup = useViewLookup(page ? "" : query, scope);
  const viewSaves = useSavesById(viewLookup.ids, scope?.deleted);

  const recentIds = useMemo(
    () => recents.slice(0, RECENT_LIMIT * 2).map((entry) => entry.saveId),
    [recents],
  );
  const recentSaves = useSavesById(page || query ? [] : recentIds);
  const hitIds = useMemo(() => lookup.hits.map((hit) => hit.id), [lookup.hits]);
  const hitSaves = useSavesById(hitIds);

  const folderEntries = useMemo<Array<MenuEntry>>(
    () =>
      folderRows.map((folder) => ({
        id: `folder:${folder.id}`,
        group: t("foldersHeading"),
        label: folder.name,
        icon: <IconFolder aria-hidden />,
        run: () => selectLibraryNav({ kind: "folder", id: folder.id }),
      })),
    [folderRows],
  );

  const viewEntries = useMemo<Array<MenuEntry>>(
    () =>
      views
        .filter((view) => view.kind !== "group")
        .map((view) => ({
          id: `view:${view.id}`,
          group: t("savedViewsHeading"),
          label: view.name,
          icon: <IconMagnifier aria-hidden />,
          run: () => savedViews.select(view.id),
        })),
    [views],
  );

  const saveEntries = useMemo<Array<MenuEntry>>(() => {
    const via = new Map(lookup.hits.map((hit) => [hit.id, hit.via]));
    const local = new Map(
      [...viewSaves, ...(scope?.pick(hitSaves) ?? [])].map((save) => [
        save.id,
        save,
      ]),
    );
    const rest = hitSaves.filter((save) => !local.has(save.id));
    const entry = (save: Save, rank: number, boost: number) =>
      saveEntry(save, {
        id: `save:${save.id}`,
        group:
          boost && scope
            ? t("inScopeHeading", { name: scope.name })
            : t("savesHeading"),
        openId,
        onOpenSave,
        ...(via.get(save.id) === "semantic"
          ? { floor: MIN_SCORE + 0.01 + boost - rank * 0.0005, weight: 0 }
          : {
              floor: MIN_SCORE + 0.06 + boost - rank * 0.004,
              weight: KEYWORD_SAVE_WEIGHT + boost,
            }),
      });
    return [
      ...[...local.values()].map((save, rank) =>
        entry(save, rank, IN_VIEW_BOOST),
      ),
      ...rest.map((save, rank) => entry(save, rank, 0)),
    ];
  }, [hitSaves, viewSaves, lookup.hits, openId, onOpenSave, scope]);

  const recentEntries = useMemo<Array<MenuEntry>>(
    () =>
      recentSaves.slice(0, RECENT_LIMIT).map((save) =>
        saveEntry(save, {
          id: `recent:${save.id}`,
          group: t("recentHeading"),
          openId,
          onOpenSave,
        }),
      ),
    [recentSaves, openId, onOpenSave],
  );

  const pageEntries = useMemo<Array<MenuEntry>>(() => {
    if (!page) {
      return [];
    }
    if (page.kind === "actions") {
      return [...page.entries];
    }
    return viewEntries.map((entry) => ({ ...entry, group: "" }));
  }, [page, viewEntries]);

  const model = useMemo(() => {
    if (page) {
      const ranked = rankEntries(pageEntries, query);
      const create =
        query && page.kind === "actions" ? page.create?.(query) : null;
      return buildModel({
        ranked,
        byScore: Boolean(query),
        limits: PAGE_LIMITS,
        status: ranked.length === 0 && !create ? NO_RESULTS : null,
        footer: create ? { entry: create, score: 0, ranges: [] } : null,
      });
    }
    const hasViews = viewEntries.length > 0;
    const entries: Array<MenuEntry> = query
      ? [
          ...contextEntries,
          ...COMMAND_ENTRIES,
          ...(hasViews ? [APPLY_VIEW_ENTRY] : []),
          ...folderEntries,
          ...viewEntries,
          ...saveEntries,
        ]
      : [
          ...contextEntries,
          ...recentEntries,
          ...COMMAND_ENTRIES,
          ...(hasViews ? [APPLY_VIEW_ENTRY] : []),
        ];
    const ranked = rankEntries(entries, query);
    const waiting =
      (lookup.searching || viewLookup.searching) && saveEntries.length === 0;
    return buildModel({
      ranked,
      byScore: Boolean(query),
      limits: ROOT_LIMITS,
      status: !query
        ? null
        : waiting
          ? SEARCHING
          : ranked.length === 0
            ? NO_RESULTS
            : null,
      footer: query
        ? { entry: searchLibraryEntry(query, scope), score: 0, ranges: [] }
        : null,
    });
  }, [
    page,
    pageEntries,
    query,
    contextEntries,
    recentEntries,
    folderEntries,
    viewEntries,
    saveEntries,
    lookup.searching,
    viewLookup.searching,
    scope,
  ]);

  const resultCount = model.entries.length - (model.footer ? 1 : 0);
  return { model, resultCount };
}
