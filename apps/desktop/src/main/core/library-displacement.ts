import { watch } from "node:fs";
import type { FSWatcher } from "node:fs";
import log from "electron-log/main.js";
import {
  onLibraryDisplaced,
  refreshLibraryPlacement,
} from "../lib/library-placement";
import { libraryRoot } from "../paths";
import { inShownLibrary } from "./open-library";
import { reconcileLibrary } from "./scan";

const WATCH_INTERVAL_MS = 5000;

/** Notice when the open library folder disappears or is replaced while Pond is running. */
export function startLibraryDisplacementWatch(
  /** The watch belongs to the app and is made outside any Library, so each look at the Saves enters the one shown. */
  look: () => Promise<void> = async () => {
    await reconcileLibrary();
  },
): () => void {
  const reconcile = () => inShownLibrary(look);
  let watcher: FSWatcher | null = null;
  let awaitingReturn = false;
  let warned = false;
  const stopNotices = onLibraryDisplaced(() => {
    awaitingReturn = true;
    void reconcile().catch((cause: unknown) =>
      log.warn("[pond library] couldn't mark saves with missing files", cause),
    );
  });

  const check = (): void => {
    const root = libraryRoot();
    const placement = refreshLibraryPlacement(root);
    if (placement === "present" && awaitingReturn) {
      awaitingReturn = false;
      void reconcile().catch((cause: unknown) =>
        log.warn(
          "[pond library] couldn't restore saves after the folder returned",
          cause,
        ),
      );
    }
    if (!watcher && placement !== "missing") arm();
  };

  const arm = (): void => {
    watcher?.close();
    watcher = null;
    try {
      watcher = watch(libraryRoot(), () => check());
      watcher.on("error", () => {
        watcher?.close();
        watcher = null;
      });
      warned = false;
    } catch (error) {
      if (!warned) {
        warned = true;
        log.warn("[pond library] displacement watch unavailable", error);
      }
    }
  };

  arm();
  check();
  const timer = setInterval(check, WATCH_INTERVAL_MS);
  timer.unref();
  return () => {
    stopNotices();
    watcher?.close();
    clearInterval(timer);
  };
}
