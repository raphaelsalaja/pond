import { userError } from "../../../shared/user-error";
import { besideLibraryOfWindow } from "../../lib/window-libraries";
import { libraryBackupQueries } from "./library-backups";
import { libraryLocationMaintenanceQueries } from "./library-location-maintenance";
import { libraryLocationOpenQueries } from "./library-location-open";
import {
  serializeLocationChange,
  waitForLibraryLocationChanges,
} from "./library-location-runtime";
import type { QueryHandlerMap } from "./params";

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

export const libraryLocationQueries = {
  ...locationQueries,
  "library.createAt": (
    ...args: Parameters<(typeof locationQueries)["library.createAt"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.createAt"](...args),
    );
  },
  "library.switchTo": (
    ...args: Parameters<(typeof locationQueries)["library.switchTo"]>
  ) =>
    serializeLocationChange(() => locationQueries["library.switchTo"](...args)),
  "library.move": (
    ...args: Parameters<(typeof locationQueries)["library.move"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.move"](...args),
    );
  },
  "library.backupTo": (
    ...args: Parameters<(typeof locationQueries)["library.backupTo"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.backupTo"](...args),
    );
  },
  "library.restoreBackup": (
    ...args: Parameters<(typeof locationQueries)["library.restoreBackup"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.restoreBackup"](...args),
    );
  },
  "library.rename": (
    ...args: Parameters<(typeof locationQueries)["library.rename"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.rename"](...args),
    );
  },
  "library.mergeFrom": (
    ...args: Parameters<(typeof locationQueries)["library.mergeFrom"]>
  ) => {
    firstWindowOnly(args[1]);
    return serializeLocationChange(() =>
      locationQueries["library.mergeFrom"](...args),
    );
  },
} satisfies QueryHandlerMap;

export { waitForLibraryLocationChanges };
