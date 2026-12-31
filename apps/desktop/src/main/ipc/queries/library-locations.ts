import { z } from "zod";
import { userError } from "../../../shared/user-error";
import { besideLibraryOfWindow } from "../../lib/window-libraries";
import { libraryWindows } from "../../library-windows";
import { libraryBackupQueries } from "./library-backups";
import { libraryLocationMaintenanceQueries } from "./library-location-maintenance";
import { libraryLocationOpenQueries } from "./library-location-open";
import {
  serializeLocationChange,
  waitForLibraryLocationChanges,
} from "./library-location-runtime";
import type { QueryHandlerMap, QueryParams } from "./params";

const locationQueries = {
  ...libraryLocationOpenQueries,
  ...libraryLocationMaintenanceQueries,
  ...libraryBackupQueries,
} satisfies QueryHandlerMap;

/**
 * Creating, moving, renaming, merging and restoring change the Library the first window
 * shows and stop its work meanwhile. A second window only reads and edits its own Library,
 * so it is told where to do this instead of doing it to the other window's Library.
 */
function firstWindowOnly(event: { sender: { id: number } } | undefined): void {
  if (event && besideLibraryOfWindow(event.sender.id) !== undefined) {
    throw userError(
      "This works in Pond's first window. Open this Library there, then try again.",
    );
  }
}

const TextSchema = z.string();
const FieldsSchema = z.record(z.string(), z.unknown());

/** The folders a location change names, whatever its fields are called. */
function namedPaths(raw: QueryParams | undefined): Array<string> {
  const fields = FieldsSchema.safeParse(raw);
  if (!fields.success) return [];
  return Object.values(fields.data).flatMap((value) => {
    const text = TextSchema.safeParse(value);
    return text.success && text.data.trim() ? [text.data.trim()] : [];
  });
}

/**
 * Runs a change of the first window's Library in turn. A Library it names may still be
 * closing behind a second window that has gone. That close ends first, before any work
 * stops or the pointer moves, so the first window is never left on a Library it could not
 * open. A close that waits for an import is not waited for: the change is refused instead.
 */
function changeLocation<T>(
  raw: QueryParams | undefined,
  change: () => Promise<T>,
): Promise<T> {
  return serializeLocationChange(async () => {
    const busy = await libraryWindows.settleClosing(namedPaths(raw));
    if (busy) throw userError(busy);
    return change();
  });
}

export const libraryLocationQueries = {
  ...locationQueries,
  "library.createAt": (
    ...args: Parameters<(typeof locationQueries)["library.createAt"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.createAt"](...args),
    );
  },
  "library.switchTo": (
    ...args: Parameters<(typeof locationQueries)["library.switchTo"]>
  ) =>
    changeLocation(args[0], () => locationQueries["library.switchTo"](...args)),
  "library.move": (
    ...args: Parameters<(typeof locationQueries)["library.move"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.move"](...args),
    );
  },
  "library.backupTo": (
    ...args: Parameters<(typeof locationQueries)["library.backupTo"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.backupTo"](...args),
    );
  },
  "library.restoreBackup": (
    ...args: Parameters<(typeof locationQueries)["library.restoreBackup"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.restoreBackup"](...args),
    );
  },
  "library.rename": (
    ...args: Parameters<(typeof locationQueries)["library.rename"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.rename"](...args),
    );
  },
  "library.mergeFrom": (
    ...args: Parameters<(typeof locationQueries)["library.mergeFrom"]>
  ) => {
    firstWindowOnly(args[1]);
    return changeLocation(args[0], () =>
      locationQueries["library.mergeFrom"](...args),
    );
  },
} satisfies QueryHandlerMap;

export { waitForLibraryLocationChanges };
