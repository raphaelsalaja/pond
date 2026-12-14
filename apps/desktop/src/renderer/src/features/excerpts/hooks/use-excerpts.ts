import type { ExcerptView } from "@shared/excerpt-contracts";
import log from "electron-log/renderer";
import { useEffect, useState } from "react";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";

const NONE: ReadonlyArray<ExcerptView> = [];

/**
 * Reads a list of Excerpts and reads it again whenever an Excerpt or a Save
 * changes, since a Save's edit, trash or deletion changes how its Excerpts stand.
 */
function useExcerptQuery(
  key: string | null,
  read: () => Promise<Array<ExcerptView>>,
): ReadonlyArray<ExcerptView> {
  const [result, setResult] = useState<{
    key: string;
    views: ReadonlyArray<ExcerptView>;
  } | null>(null);
  useEffect(() => {
    if (key === null) return;
    let active = true;
    const refresh = async () => {
      try {
        const views = await read();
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
    // oxlint-disable-next-line react-hooks/exhaustive-deps -- `key` names what `read` reads.
  }, [key]);
  return key !== null && result?.key === key ? result.views : NONE;
}

/** A Save's Excerpts, newest first. */
export function useSourceExcerpts(saveId: string): ReadonlyArray<ExcerptView> {
  return useExcerptQuery(`source:${saveId}`, () =>
    window.pond.query("excerpts.list", { sourceId: saveId }),
  );
}

/** These Excerpts, in no set order. One missing from the result is gone. */
export function useExcerptViews(
  ids: ReadonlyArray<string>,
): ReadonlyArray<ExcerptView> {
  const key = ids.length > 0 ? `ids:${[...ids].sort().join(",")}` : null;
  return useExcerptQuery(key, () =>
    window.pond.query("excerpts.getMany", { ids: [...ids] }),
  );
}
