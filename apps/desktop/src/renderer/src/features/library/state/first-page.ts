import { LibraryQueryRequestSchema } from "@shared/library-query";
import type {
  LibraryQueryPage,
  LibraryQueryRequest,
} from "@shared/library-query";
import log from "electron-log/renderer";
import { libraryScopedKey } from "@/shared/lib/library-scope";

/**
 * Pond opens on the list it closed on, but the list can only ask for its Saves once the whole shell has mounted. The
 * last request is kept, so the next launch asks for it while the shell still loads.
 */
interface FirstPage {
  /** The request as the list writes it, which is how the list recognises its own. */
  key: string;
  page: Promise<LibraryQueryPage>;
  stop(): void;
}

const STORAGE_KEY = "pond:firstPage";

let first: FirstPage | null = null;

function drop(): void {
  first?.stop();
  first = null;
}

function readRequest(): { key: string; request: LibraryQueryRequest } | null {
  try {
    const key = localStorage.getItem(libraryScopedKey(STORAGE_KEY));
    if (!key) return null;
    const parsed = LibraryQueryRequestSchema.safeParse(JSON.parse(key));
    return parsed.success ? { key, request: parsed.data } : null;
  } catch {
    /** Storage can be disabled or hold something else; the list then asks for itself. */
    return null;
  }
}

/** Asks for the list Pond closed on as the page starts. */
export function bootFirstPage(): void {
  const stored = readRequest();
  if (!stored) return;
  const page = window.pond.query("saves.queryPage", stored.request);
  page.catch((cause: unknown) => {
    log.warn("[pond library] first page failed", cause);
  });
  /** The list isn't listening yet, so a change that lands before it opens makes this page out of date. */
  first = { key: stored.key, page, stop: window.pond.onSyncAction(drop) };
}

/** Hands the launch page over once, if it answers this request. Every later request reads the Library again. */
export function takeFirstPage({
  cursor,
  limit,
  ...request
}: LibraryQueryRequest): Promise<LibraryQueryPage> | null {
  const held = first;
  drop();
  if (!held || cursor || limit) return null;
  return held.key === JSON.stringify(request) ? held.page : null;
}

/** These ask for something new on every launch, so last time's request can't answer them. */
function changesEachLaunch({ sortKey, scope }: LibraryQueryRequest): boolean {
  return (
    sortKey === "random" ||
    scope?.savedSince !== undefined ||
    scope?.saveIds !== undefined
  );
}

/** Keeps the request for the next launch. */
export function rememberFirstPage(request: LibraryQueryRequest): void {
  const key = libraryScopedKey(STORAGE_KEY);
  try {
    if (changesEachLaunch(request)) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(request));
  } catch {
    /** Storage can be full or disabled; the next launch then waits for the list to ask. */
  }
}
