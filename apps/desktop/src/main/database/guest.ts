import { AsyncLocalStorage } from "node:async_hooks";
import type { SyncAction } from "@pond/schema/db";
import type { PondPaths } from "../paths";
import type { Db } from "./client";

/**
 * The Library the running code works on. A request or a visit enters it, and everything
 * it awaits or schedules from there keeps it, whichever Library opens meanwhile.
 */
interface LibraryContext {
  paths: PondPaths;
  db: Db;
  library: { id: string; name: string };
  /** Set while this process edits the Library: true once another process has taken it, so a write must not commit. */
  lost?: () => boolean;
  /** Told of each change made to this Library. The open Library's window and listeners never are. */
  onSyncAction?: (action: SyncAction) => void;
  /** Set for a Library this process has open, whose window, listeners and caches are live. */
  open?: true;
}

export const guestLibrary = new AsyncLocalStorage<LibraryContext>();

/** The Library the running code is visiting: one this process hasn't got open. */
export function visitedLibrary(): LibraryContext | undefined {
  const library = guestLibrary.getStore();
  return library?.open ? undefined : library;
}

/**
 * Runs `run` with no Library of its own. Work that outlives the Library it was started
 * from starts here: a timer or a queue made inside a Library keeps that Library for good,
 * and would go on asking for it after it closed.
 */
export function outsideLibrary<T>(run: () => T): T {
  return guestLibrary.exit(run);
}

/** Runs work in the Library that was current when the scope was taken. */
export type LibraryScope = <T>(run: () => T) => T;

/**
 * Keeps the Library the caller is in, for work that must run in it later whoever asks
 * for it: a queue kicked from another Library's request still works on its own.
 */
export function libraryScope(): LibraryScope {
  const library = guestLibrary.getStore();
  return library
    ? (run) => guestLibrary.run(library, run)
    : (run) => guestLibrary.exit(run);
}
