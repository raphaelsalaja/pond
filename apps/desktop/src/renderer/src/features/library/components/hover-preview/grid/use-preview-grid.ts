import log from "electron-log/renderer";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { CardLayoutItem } from "@/features/library/components/layouts/packing";
import { useMediaPickOptions } from "@/features/saves";
import { layoutAspectFor, useAspectVersion } from "@/features/saves/media";
import { resultNavigation, selection } from "@/features/saves/navigation";
import { ensureSaves, useSavesById } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import { layoutPreviewGrid, PREVIEW_GRID_GAP } from "./layout";

/** Saves load this many at a time, so previewing a whole Library never reads all of it. */
const PREVIEW_GRID_PAGE = 200;
/** Opening at a cursor past this many pages starts from the top instead. */
const MAX_OPENING_PAGES = 5;
/** Matches the popup's own limits, so the grid and a single Save fill the same space. */
const WINDOW_MARGIN = 96;
const MAX_WIDTH = 1200;
const MAX_HEIGHT = 900;
/** Room for the floating controls, which sit 12px in from the top. */
export const PREVIEW_GRID_TOP = 60;

export interface PreviewGridModel {
  items: ReadonlyArray<CardLayoutItem>;
  saves: ReadonlyMap<string, Save>;
  /** The whole selection in Library order, loaded or not. */
  order: ReadonlyArray<string>;
  contentWidth: number;
  contentHeight: number;
  popup: { width: number; height: number };
  loadMore: () => void;
}

function subscribeToResize(listener: () => void): () => void {
  window.addEventListener("resize", listener);
  return () => window.removeEventListener("resize", listener);
}

function sortByResults(
  ids: ReadonlyArray<string>,
  results: ReadonlyArray<string>,
): Array<string> {
  const rank = new Map(results.map((id, index) => [id, index]));
  const last = results.length;
  return ids.toSorted((a, b) => (rank.get(a) ?? last) - (rank.get(b) ?? last));
}

/** Selections keep the order Saves were picked in; this puts them in the order the Library shows. */
function useLibraryOrder(ids: ReadonlyArray<string>): ReadonlyArray<string> {
  const [full, setFull] = useState<{
    ids: ReadonlyArray<string>;
    order: ReadonlyArray<string>;
  } | null>(null);
  const loaded = useMemo(() => {
    const results = resultNavigation.loaded();
    const known = new Set(results);
    return {
      order: sortByResults(ids, results),
      complete: ids.every((id) => known.has(id)),
    };
  }, [ids]);
  useEffect(() => {
    if (loaded.complete) return;
    let live = true;
    void resultNavigation
      .ids()
      .then((results) => {
        if (live) setFull({ ids, order: sortByResults(ids, results) });
      })
      .catch((cause: unknown) => {
        log.warn("[pond preview] couldn't read the Library order", cause);
      });
    return () => {
      live = false;
    };
  }, [ids, loaded]);
  return full?.ids === ids ? full.order : loaded.order;
}

function openingLimit(order: ReadonlyArray<string>): number {
  const cursor = selection.getCursor();
  const index = cursor === null ? 0 : Math.max(0, order.indexOf(cursor));
  const pages = Math.floor(index / PREVIEW_GRID_PAGE) + 1;
  return PREVIEW_GRID_PAGE * (pages > MAX_OPENING_PAGES ? 1 : pages);
}

export function usePreviewGrid(ids: ReadonlyArray<string>): PreviewGridModel {
  const order = useLibraryOrder(ids);
  const [limit, setLimit] = useState(() => openingLimit(order));
  const [pagedIds, setPagedIds] = useState(ids);
  const [settled, setSettled] = useState<ReadonlyArray<string> | null>(null);
  if (pagedIds !== ids) {
    setPagedIds(ids);
    setLimit(openingLimit(order));
  }
  const page = useMemo(() => order.slice(0, limit), [limit, order]);
  useEffect(() => {
    let live = true;
    void ensureSaves(page)
      .catch((cause: unknown) => {
        log.warn("[pond preview] couldn't load the selected Saves", cause);
      })
      .finally(() => {
        if (live) setSettled(page);
      });
    return () => {
      live = false;
    };
  }, [page]);

  const saves = useSavesById(page);
  const pickOptions = useMediaPickOptions();
  const aspectVersion = useAspectVersion();
  const windowWidth = useSyncExternalStore(
    subscribeToResize,
    () => window.innerWidth,
  );
  const windowHeight = useSyncExternalStore(
    subscribeToResize,
    () => window.innerHeight,
  );
  const more = page.length < order.length;
  const chromeHeight = PREVIEW_GRID_TOP + PREVIEW_GRID_GAP;
  const layout = useMemo(() => {
    void aspectVersion;
    return layoutPreviewGrid(
      saves.map((save) => ({
        id: save.id,
        aspect: layoutAspectFor(save, pickOptions),
      })),
      {
        width:
          Math.min(MAX_WIDTH, windowWidth - WINDOW_MARGIN) -
          2 * PREVIEW_GRID_GAP,
        height:
          Math.min(MAX_HEIGHT, windowHeight - WINDOW_MARGIN) - chromeHeight,
      },
      more,
    );
  }, [
    aspectVersion,
    chromeHeight,
    more,
    pickOptions,
    saves,
    windowHeight,
    windowWidth,
  ]);
  const byId = useMemo(
    () => new Map(saves.map((save) => [save.id, save])),
    [saves],
  );

  return {
    items: layout.items,
    saves: byId,
    order,
    contentWidth: layout.width,
    contentHeight: layout.totalHeight,
    popup: {
      width: layout.width + 2 * PREVIEW_GRID_GAP,
      height: Math.min(
        layout.totalHeight + chromeHeight,
        MAX_HEIGHT,
        windowHeight - WINDOW_MARGIN,
      ),
    },
    loadMore: () => {
      if (more && settled === page) setLimit(limit + PREVIEW_GRID_PAGE);
    },
  };
}
