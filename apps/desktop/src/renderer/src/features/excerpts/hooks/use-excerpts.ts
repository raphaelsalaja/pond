import type { ExcerptView } from "@shared/excerpt-contracts";
import log from "electron-log/renderer";
import { useEffect, useMemo, useState } from "react";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";

const NONE: ReadonlyArray<ExcerptView> = [];

/** What to read: one Save's Excerpts, or these Excerpts. */
type ExcerptRead =
  | { kind: "source"; saveId: string }
  | { kind: "ids"; ids: ReadonlyArray<string> };

/** A list of Excerpts, and whether it has been read yet. */
interface ExcerptList {
  views: ReadonlyArray<ExcerptView>;
  ready: boolean;
}

/** These Excerpts by id, once read. One missing after `ready` is gone. */
export interface ExcerptMap {
  byId: ReadonlyMap<string, ExcerptView>;
  ready: boolean;
}

function keyOf(read: ExcerptRead | null): string | null {
  if (!read) return null;
  return read.kind === "source"
    ? `source:${read.saveId}`
    : `ids:${read.ids.join(",")}`;
}

/** As many as the Library hands back at once. */
const PAGE = 1000;

/** Every Excerpt of a Save, a page at a time until a page comes back short. */
async function sourceExcerpts(
  sourceId: string,
  offset = 0,
): Promise<Array<ExcerptView>> {
  const page = await window.pond.query("excerpts.list", {
    sourceId,
    limit: PAGE,
    offset,
  });
  if (page.length < PAGE) return page;
  return [...page, ...(await sourceExcerpts(sourceId, offset + PAGE))];
}

function run(key: string): Promise<Array<ExcerptView>> {
  if (key.startsWith("source:")) {
    return sourceExcerpts(key.slice("source:".length));
  }
  return window.pond.query("excerpts.getMany", {
    ids: key.slice("ids:".length).split(","),
  });
}

/**
 * Reads a list of Excerpts and reads it again whenever an Excerpt or a Save
 * changes, since a Save's edit, trash or deletion changes how its Excerpts stand.
 */
function useExcerptQuery(read: ExcerptRead | null): ExcerptList {
  const key = keyOf(read);
  const [result, setResult] = useState<{
    key: string;
    views: ReadonlyArray<ExcerptView>;
  } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let active = true;
    const refresh = async () => {
      try {
        const views = await run(key);
        if (active) setResult({ key, views });
      } catch (cause) {
        log.warn("[pond excerpts] couldn't read Excerpts", cause);
      }
    };
    void refresh();
    const off = onSyncRefetch({
      models: ["excerpt", "save"],
      delayMs: 300,
      run: refresh,
    });
    return () => {
      active = false;
      off();
    };
  }, [key]);
  if (key === null) return { views: NONE, ready: true };
  if (result?.key === key) return { views: result.views, ready: true };
  /** A set of ids that grew or shrank keeps what it had while it reads again, so cards don't blank. */
  const keep =
    result && key.startsWith("ids:") && result.key.startsWith("ids:");
  return { views: keep ? result.views : NONE, ready: false };
}

/** A Save's Excerpts, newest first. */
export function useSourceExcerpts(saveId: string): ReadonlyArray<ExcerptView> {
  return useExcerptQuery({ kind: "source", saveId }).views;
}

/** These Excerpts by id. `ids` should be sorted, so the same set reads once. */
export function useExcerptViews(ids: ReadonlyArray<string>): ExcerptMap {
  const { views, ready } = useExcerptQuery(
    ids.length > 0 ? { kind: "ids", ids } : null,
  );
  const byId = useMemo(
    () => new Map(views.map((view) => [view.excerpt.id, view])),
    [views],
  );
  return { byId, ready };
}
