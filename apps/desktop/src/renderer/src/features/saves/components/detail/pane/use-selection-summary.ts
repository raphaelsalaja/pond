import { isBackgroundWrite } from "@shared/background-fields";
import { messages } from "@shared/i18n";
import { summarizeSaves } from "@shared/selection-summary";
import type { SelectionSummary } from "@shared/selection-summary";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ensureSaves, READ_SIZE } from "@/features/saves/lib/ensure-saves";
import { pool } from "@/features/saves/state/pool";
import type { Save } from "@/features/saves/types";
import { errorCopy } from "@/shared/lib/error-copy";

const t = messages("saveDetails");

/** One edit to a large selection sends an action per Save, so they share one read. */
const REFRESH_DELAY_MS = 150;

interface Loaded {
  ids: ReadonlyArray<string>;
  summary: SelectionSummary;
}

interface Failure {
  ids: ReadonlyArray<string>;
  message: string;
}

/**
 * What the selected Saves have in common, or `null` while it loads.
 * A few missing Saves load in full. Past that the main process adds the selection up, so Select All
 * doesn't bring the whole Library into the window.
 */
export function useSelectionSummary(
  ids: ReadonlyArray<string>,
  saves: ReadonlyArray<Save>,
) {
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const refresh = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopListening: (() => void) | undefined;
    /** Only the newest read may land, since an older one can miss an edit. */
    let newest = 0;
    const fail = (message: string) => {
      if (active) setFailure({ ids, message });
    };
    const failed = (cause: unknown) =>
      fail(errorCopy(cause, t("loadSavesFailedMessage")));
    const read = async () => {
      const turn = ++newest;
      const summary = await window.pond.query("saves.selectionSummary", {
        ids: [...ids],
      });
      if (!active || turn !== newest) return;
      if (summary.count < ids.length) fail(t("saveUnavailableMessage"));
      else {
        setFailure(null);
        setLoaded({ ids, summary });
      }
    };
    const reload = () => read().catch(failed);
    const missing = ids.filter((id) => !pool.get(id));
    if (missing.length <= READ_SIZE) {
      void ensureSaves(missing)
        .then(() => {
          if (ids.some((id) => !pool.get(id))) {
            fail(t("saveUnavailableMessage"));
          }
        })
        .catch(failed);
    } else {
      const selected = new Set(ids);
      stopListening = window.pond.onSyncAction((action) => {
        if (action.modelName !== "save" || !selected.has(action.modelId)) {
          return;
        }
        if (timer || isBackgroundWrite(action, { searching: false })) return;
        timer = setTimeout(() => {
          timer = undefined;
          void reload();
        }, REFRESH_DELAY_MS);
      });
      refresh.current = reload;
      /** The previews come from the first Saves. */
      void ensureSaves(ids.slice(0, READ_SIZE)).then(reload, failed);
    }
    return () => {
      active = false;
      stopListening?.();
      if (timer) clearTimeout(timer);
      refresh.current = async () => {};
    };
  }, [ids, attempt]);

  const complete = saves.length === ids.length;
  const summary = useMemo(
    () =>
      complete
        ? summarizeSaves(saves)
        : loaded?.ids === ids
          ? loaded.summary
          : null,
    [complete, saves, loaded, ids],
  );

  return {
    summary,
    error: failure?.ids === ids ? failure.message : null,
    retry: useCallback(() => {
      setFailure(null);
      setAttempt((value) => value + 1);
    }, []),
    /** Shows an edit at once, as the loaded Saves already do. `refresh` puts back what was stored. */
    preview: useCallback((change: Partial<SelectionSummary>) => {
      setLoaded(
        (current) =>
          current && { ...current, summary: { ...current.summary, ...change } },
      );
    }, []),
    refresh: useCallback(() => refresh.current(), []),
  };
}
