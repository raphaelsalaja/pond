import log from "electron-log/renderer";
import { useEffect, useState } from "react";
import { ensureSaves } from "@/features/saves/lib/ensure-saves";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";

const NONE: ReadonlyArray<string> = [];

function sameIds(a: ReadonlyArray<string>, b: ReadonlyArray<string>): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/**
 * The Notes that link to this Save, newest first. Any Save write can add or
 * remove a link, so the list reloads after each burst of them.
 */
export function useMentionedBy(saveId: string): ReadonlyArray<string> {
  const [result, setResult] = useState<{
    saveId: string;
    ids: ReadonlyArray<string>;
  } | null>(null);

  useEffect(() => {
    let active = true;
    const refresh = async () => {
      try {
        const { ids } = await window.pond.query("saves.mentionedBy", {
          id: saveId,
        });
        await ensureSaves(ids);
        if (!active) return;
        setResult((previous) =>
          previous?.saveId === saveId && sameIds(previous.ids, ids)
            ? previous
            : { saveId, ids },
        );
      } catch (cause) {
        log.warn("[pond detail] mentions failed", cause);
      }
    };
    void refresh();
    const off = onSyncRefetch({ models: ["save"], delayMs: 300, run: refresh });
    return () => {
      active = false;
      off();
    };
  }, [saveId]);

  return result?.saveId === saveId ? result.ids : NONE;
}
