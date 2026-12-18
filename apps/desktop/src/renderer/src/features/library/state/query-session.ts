import type {
  LibraryQueryPage,
  LibraryQueryRequest,
} from "@shared/library-query";
import { dequal } from "dequal/lite";
import log from "electron-log/renderer";
import { errorCopy } from "@/shared/lib/error-copy";
export interface QuerySessionState {
  page: LibraryQueryPage | null;
  loading: boolean;
  error: string | null;
}
export interface QuerySessionRuntime {
  page(request: LibraryQueryRequest): Promise<LibraryQueryPage>;
  ids(request: LibraryQueryRequest): Promise<{ ids: Array<string> }>;
  /** Reloads these Saves into the pool. */
  refresh(ids: ReadonlyArray<string>): Promise<void>;
  /** Loads only the Saves the pool doesn't hold, and returns the ids it loaded. */
  ensure(ids: ReadonlyArray<string>): Promise<ReadonlyArray<string>>;
  /** Waits until the app is idle. */
  idle(): Promise<void>;
}

interface LoadMode {
  append: boolean;
  /** A sync reload: the pool already applied the changed rows, and results stay on screen without a loading state. */
  background: boolean;
  /** Rows to ask for. The query's own page size applies without it. */
  limit?: number;
}
function scopeKey(request: LibraryQueryRequest): string {
  return JSON.stringify({ ...request, keywords: undefined });
}

const PAGE_SIZE = 250;
/** Rows refreshed per request, so refreshing a long list never holds up a frame or the main process. */
const REFRESH_SIZE = 250;

/** Each page filters, counts and sorts the whole Library again, so a reload asks for every loaded row at once. */
function reloadSize(page: LibraryQueryPage | null): number | undefined {
  return page && page.ids.length > PAGE_SIZE ? page.ids.length : undefined;
}

const CACHED_PAGES = 16;
/** Sync keeps held rows current, so going back and forth between collections reads a row again at most this often. */
const REFRESH_AFTER_MS = 60_000;

interface RuntimeCache {
  /** Revisiting a collection draws its last page at once, then the reload replaces it. */
  pages: Map<string, LibraryQueryPage>;
  /** When each row was last read from the Library. */
  readAt: Map<string, number>;
}

const caches = new WeakMap<QuerySessionRuntime, RuntimeCache>();

function cacheFor(runtime: QuerySessionRuntime): RuntimeCache {
  const existing = caches.get(runtime);
  if (existing) return existing;
  const cache: RuntimeCache = { pages: new Map(), readAt: new Map() };
  caches.set(runtime, cache);
  return cache;
}

function rememberPage(
  pages: Map<string, LibraryQueryPage>,
  key: string,
  page: LibraryQueryPage,
): void {
  pages.delete(key);
  pages.set(key, page);
  if (pages.size <= CACHED_PAGES) return;
  const oldest = pages.keys().next();
  if (!oldest.done) pages.delete(oldest.value);
}

export function cachedQueryPage(
  runtime: QuerySessionRuntime,
  request: LibraryQueryRequest,
): LibraryQueryPage | null {
  return cacheFor(runtime).pages.get(JSON.stringify(request)) ?? null;
}

export function createQuerySession(
  runtime: QuerySessionRuntime,
  emit: (state: QuerySessionState) => void,
) {
  const { pages, readAt } = cacheFor(runtime);
  let request: LibraryQueryRequest | null = null;
  let key = "";
  let pageKey = "";
  let sequence = 0;
  let active = false;
  let state: QuerySessionState = { page: null, loading: true, error: null };
  function update(patch: Partial<QuerySessionState>) {
    state = { ...state, ...patch };
    emit(state);
  }
  function markRead(ids: ReadonlyArray<string>): void {
    const now = Date.now();
    for (const id of ids) readAt.set(id, now);
  }
  function readLongAgo(id: string): boolean {
    const at = readAt.get(id);
    return at === undefined || Date.now() - at >= REFRESH_AFTER_MS;
  }
  async function refreshRows(
    ids: ReadonlyArray<string>,
    current: () => boolean,
  ): Promise<void> {
    for (let at = 0; at < ids.length && current(); at += REFRESH_SIZE) {
      const step = ids.slice(at, at + REFRESH_SIZE);
      await runtime.refresh(step);
      markRead(step);
      /** The rows below the first screens can give way to scrolling. */
      await runtime.idle();
    }
  }
  async function run({ append, background, limit }: LoadMode): Promise<void> {
    if (!request || (append && (active || !state.page?.nextCursor))) return;
    const captured = request;
    const capturedKey = key;
    const ticket = ++sequence;
    active = true;
    const previous = pageKey === capturedKey ? state.page : null;
    if (!background) update({ loading: true, error: null });
    const current = () => ticket === sequence && capturedKey === key;
    try {
      const size = append ? limit : reloadSize(previous);
      const result = await runtime.page({
        ...captured,
        ...(size && { limit: size }),
        cursor: append ? previous?.nextCursor : null,
      });
      if (!current()) return;
      /**
       * Rows the pool already holds paint at once; a scope change refreshes them after,
       * instead of holding the grid behind a fetch and parse of every row.
       */
      markRead(await runtime.ensure(result.ids));
      if (!current()) return;
      if (!background) {
        void refreshRows(result.ids.filter(readLongAgo), current).catch(
          (cause: unknown) => {
            log.warn("[pond library] refreshing page rows failed", cause);
          },
        );
      }
      const page = {
        ...result,
        ids:
          append && previous
            ? [...new Set([...previous.ids, ...result.ids])]
            : result.ids,
      };
      pageKey = capturedKey;
      rememberPage(pages, capturedKey, page);
      /** Sync actions reload the page; an identical result must not rebuild the grid. */
      if (!dequal(previous, page)) {
        update({ page });
      }
    } catch (error) {
      if (!current()) {
        return;
      }
      if (append) {
        active = false;
        await run({ append: false, background: false });
        return;
      }
      update({
        error: errorCopy(error, "Couldn't complete the search. Try again."),
      });
    } finally {
      if (current()) {
        active = false;
        if (state.loading) update({ loading: false });
      }
    }
  }
  function load(append = false, limit?: number): Promise<void> {
    return run({ append, background: false, limit });
  }
  return {
    snapshot: () => state,
    setRequest(next: LibraryQueryRequest): boolean {
      const nextKey = JSON.stringify(next);
      if (nextKey === key) return false;
      /** Typing only changes keywords, so current results stay up until the debounced search replaces them. */
      const retyped = request !== null && scopeKey(request) === scopeKey(next);
      request = next;
      key = nextKey;
      sequence++;
      active = false;
      const cached = retyped ? null : (pages.get(nextKey) ?? null);
      if (cached) pageKey = nextKey;
      update({
        page: retyped ? state.page : cached,
        loading: true,
        error: null,
      });
      return retyped;
    },
    load,
    /** Re-runs the current query after sync actions, reusing rows the pool already updated. */
    reload: () => run({ append: false, background: true }),
    async allIds() {
      if (!request) return null;
      const capturedKey = key;
      const result = await runtime.ids(request);
      return key === capturedKey ? result.ids : null;
    },
    cancel() {
      sequence++;
      active = false;
    },
  };
}
