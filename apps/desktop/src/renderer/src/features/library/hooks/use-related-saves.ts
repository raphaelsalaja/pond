import type {
  LibraryQueryPage,
  LibraryQueryRequest,
} from "@shared/library-query";
import log from "electron-log/renderer";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  useSemanticQuery,
  useVisualProbe,
} from "@/features/library/state/view-store";
import { ensureSaves } from "@/features/saves/pool";
import { onSyncRefetch } from "@/shared/lib/sync-refetch";
import { usePrefs } from "@/shared/state/prefs";

/** Added to the pause before the words are searched, so the model only reads what the person stopped on. */
const RELATED_DEBOUNCE_MS = 350;
/** Related Saves trail ingest by this much, since each write would otherwise rank the whole Library again. */
const RELATED_SYNC_DELAY_MS = 1000;
const RELATED_MODELS = ["save", "save_folder", "folder", "tag"] as const;
const NO_IDS: ReadonlyArray<string> = [];
/** Waits between tries while the search model loads. A first download can take minutes, so it gives up after these. */
const RETRY_DELAYS_MS = [250, 1000, 2000, 4000, 8000] as const;

interface Answer {
  key: string;
  scope: string;
  ids: ReadonlyArray<string>;
  /** Tries that found the model still loading. Zero once the search was answered. */
  misses: number;
}

async function queryRelated(
  request: LibraryQueryRequest,
): Promise<{ ids: ReadonlyArray<string>; ready: boolean }> {
  try {
    return await window.pond.query("saves.queryRelated", request);
  } catch (error) {
    log.warn("[pond library] related search failed", error);
    return { ids: NO_IDS, ready: true };
  }
}

async function loadRows(ids: ReadonlyArray<string>): Promise<void> {
  try {
    await ensureSaves(ids);
  } catch (error) {
    log.warn("[pond library] loading related rows failed", error);
  }
}

/**
 * Saves close to the search by what they say or show, for the section under the word matches.
 *
 * The words never wait for these. Until they arrive, the ones from the previous spelling stay up
 * as the word matches do, and a change of collection or filter drops them.
 */
export function useRelatedSaves({
  request,
  page,
  loading,
}: {
  request: LibraryQueryRequest;
  page: LibraryQueryPage | null;
  loading: boolean;
}) {
  const [ai] = usePrefs("ai");
  const semanticQuery = useSemanticQuery();
  const visualProbe = useVisualProbe();
  const enabled =
    (ai.semanticSearch || ai.enableClip) &&
    request.keywordScopes === undefined &&
    Boolean(request.keywords?.trim()) &&
    /** The Semantic filter and Visual Match already rank everything listed by meaning. */
    !semanticQuery &&
    !visualProbe;
  /** Turning either index on or off changes the answer to the same search. */
  const scope = useMemo(
    () =>
      JSON.stringify([
        { ...request, keywords: undefined },
        ai.semanticSearch,
        ai.enableClip,
      ]),
    [ai.enableClip, ai.semanticSearch, request],
  );
  const key = useMemo(
    () => JSON.stringify([scope, request.keywords]),
    [request.keywords, scope],
  );
  const [held, setHeld] = useState<Answer | null>(null);
  if (held && (!enabled || held.scope !== scope)) setHeld(null);
  const answer = enabled && held?.scope === scope ? held : null;
  const misses = answer?.key === key ? answer.misses : 0;
  const answeredIds = answer?.key === key && misses === 0 ? answer.ids : null;
  const settled = answeredIds !== null || misses > RETRY_DELAYS_MS.length;
  const ticket = useRef(0);

  const load = useCallback(async () => {
    const current = ++ticket.current;
    const { ids, ready } = await queryRelated(request);
    if (current !== ticket.current) return;
    /** The total counts these, so the rows come first: the last page of words leaves no room for one still loading. */
    await loadRows(ids);
    if (current !== ticket.current) return;
    setHeld((previous) => {
      if (ready) return { key, scope, ids, misses: 0 };
      if (previous?.key !== key) return { key, scope, ids, misses: 1 };
      return previous.misses === 0
        ? previous
        : { ...previous, misses: previous.misses + 1 };
    });
  }, [key, request, scope]);

  const wordless = page !== null && page.ids.length === 0;
  useEffect(() => {
    /** Each page of words loads too, and none of them changes the answer. */
    if (!enabled || loading || settled) return;
    /** With no word matches there is nothing to read meanwhile, so the wait would only show as an empty grid. */
    const timer = setTimeout(
      () => void load(),
      RETRY_DELAYS_MS[misses - 1] ?? (wordless ? 0 : RELATED_DEBOUNCE_MS),
    );
    return () => {
      clearTimeout(timer);
      ticket.current += 1;
    };
  }, [enabled, load, loading, misses, settled, wordless]);

  useEffect(
    () =>
      enabled
        ? onSyncRefetch({
            models: RELATED_MODELS,
            delayMs: RELATED_SYNC_DELAY_MS,
            run: load,
          })
        : undefined,
    [enabled, load],
  );

  const ids = useMemo(() => {
    if (!answer || answer.ids.length === 0) return NO_IDS;
    /** Left over from other words, and some may be word matches on a page still to come, so the total can't count them. */
    if (answeredIds === null && !loading && page?.nextCursor) return NO_IDS;
    const matched = new Set(page?.ids);
    return answer.ids.filter((id) => !matched.has(id));
  }, [answer, answeredIds, loading, page]);
  /** A page of word matches still to come would push these down, so they wait for the last one. */
  const shown = page?.nextCursor ? NO_IDS : ids;

  /** The related Saves for the search as typed, for Select All. */
  const all = useCallback(async () => {
    if (!enabled) return NO_IDS;
    return answeredIds ?? (await queryRelated(request)).ids;
  }, [answeredIds, enabled, request]);

  return {
    shown,
    total: ids.length,
    /** True once the current spelling has its own answer, even an empty one. */
    settled,
    /** True until the first reply for this collection, even one that says the model is still loading. */
    pending: enabled && answer === null,
    all,
  };
}
