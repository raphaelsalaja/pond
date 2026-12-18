import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { app, dialog } from "electron";
import type { OpenDialogOptions } from "electron";
import log from "electron-log/main.js";
import { DEFAULT_LIBRARY_NAME } from "../shared/constants";
import { messages } from "../shared/i18n";
import type { MissingLibraryChoice } from "../shared/missing-library-contracts";
import { createPondBundle } from "./core/ensure-default-library";
import {
  commitLibraryPointer,
  renameRecentLibrary,
} from "./core/recent-libraries";
import { recentLibrariesFile } from "./ipc/queries/library-location-paths";
import {
  LibraryMetadataError,
  libraryNameFromPath,
  readLibraryId,
} from "./lib/library-id";
import { checkPointerSafety } from "./lib/library-pointer";
import { normalizeLibraryPath } from "./lib/path-identity";
import { relaunchApp } from "./lib/relaunch-app";
import { openMissingLibraryWindow } from "./missing-library-window";

const t = messages("dialogs");

export interface OpenProblem {
  message: string;
  detail: string;
}

function metadataProblem(error: LibraryMetadataError): OpenProblem {
  return { message: error.summary, detail: t("libraryMetadataRecoveryDetail") };
}

function unusableLibrary(): OpenProblem {
  return {
    message: t("unusableLibraryMessage"),
    detail: t("unusableLibraryDetail"),
  };
}

function checkLibrary(path: string): OpenProblem | null {
  try {
    if (readLibraryId(path) === null) {
      return unusableLibrary();
    }
  } catch (error) {
    if (error instanceof LibraryMetadataError) {
      return metadataProblem(error);
    }
    log.warn("[pond library-recovery] Library check failed", error);
    return unusableLibrary();
  }
  return checkPointerSafety(path).ok ? null : unusableLibrary();
}

function displayPath(path: string): string {
  const home = homedir();
  return path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

export type { MissingLibraryChoice };

export interface MissingLibraryPorts {
  ask(detail: string): Promise<MissingLibraryChoice>;
  pick(): Promise<string | null>;
  check(path: string): OpenProblem | null;
  create(): boolean;
  adopt(missing: string, located: string): void;
  settle?(): void;
}

function windowMissingLibraryPorts(missing: string): MissingLibraryPorts {
  const name = libraryNameFromPath(missing);
  const page = openMissingLibraryWindow(name, displayPath(missing));
  return {
    ask: (detail) => page.ask(detail),
    async pick() {
      const options: OpenDialogOptions = {
        title: t("locateLibraryTitle", { name }),
        buttonLabel: t("openButtonLabel"),
        properties: ["openFile", "openDirectory"],
      };
      const parent = page.window();
      const picked = await (parent
        ? dialog.showOpenDialog(parent, options)
        : dialog.showOpenDialog(options));
      const path = picked.filePaths[0];
      return picked.canceled || !path ? null : path;
    },
    check: checkLibrary,
    create() {
      const created = createPondBundle(
        join(app.getPath("home"), "Pond"),
        DEFAULT_LIBRARY_NAME,
      );
      if (!created.ok) {
        log.error("[pond library-recovery] New Library failed", created.reason);
      }
      return created.ok;
    },
    adopt(missing, located) {
      try {
        renameRecentLibrary(recentLibrariesFile(), missing, located);
      } catch (error) {
        log.warn("[pond library-recovery] Could not update recents", error);
      }
      commitLibraryPointer(located);
    },
    settle: () => page.settle(),
  };
}

/** Runs before paths resolve, since resolving a missing pointer recreates an empty Library in its place. */
export async function recoverMissingLibrary(
  missing: string,
  ports: MissingLibraryPorts = windowMissingLibraryPorts(missing),
): Promise<boolean> {
  const recovered = await recoverMissingLibraryLoop(missing, ports);
  if (recovered) ports.settle?.();
  return recovered;
}

async function recoverMissingLibraryLoop(
  missing: string,
  ports: MissingLibraryPorts,
): Promise<boolean> {
  let detail = t("missingLibraryDetail");
  for (;;) {
    const choice = await ports.ask(detail);
    if (choice === "quit") return false;
    if (choice === "retry") {
      if (existsSync(missing)) return true;
      detail = t("stillMissingLibraryDetail");
      continue;
    }
    if (choice === "new") {
      if (ports.create()) return true;
      detail = t("newLibraryFailedDetail");
      continue;
    }
    const path = await ports.pick();
    if (!path) continue;
    const located = normalizeLibraryPath(path);
    const problem = ports.check(located);
    if (problem) {
      detail = t("libraryProblemDetail", {
        message: problem.message,
        detail: problem.detail,
      });
      continue;
    }
    ports.adopt(missing, located);
    return true;
  }
}

/** Without a readable Library the renderer cannot boot, so recovery runs in native dialogs and relaunches. */
export async function recoverUnreadableLibrary(
  error: LibraryMetadataError,
): Promise<void> {
  let problem = metadataProblem(error);
  for (;;) {
    const { response } = await dialog.showMessageBox({
      type: "error",
      title: t("unreadableLibraryCaption"),
      message: problem.message,
      detail: problem.detail,
      buttons: [t("chooseAnotherLibraryButtonLabel"), t("quitButtonLabel")],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) {
      app.exit(0);
      return;
    }
    const picked = await dialog.showOpenDialog({
      title: t("openExistingPondTitle"),
      buttonLabel: t("openButtonLabel"),
      properties: ["openFile", "openDirectory"],
    });
    const path = picked.filePaths[0];
    if (picked.canceled || !path) continue;
    const next = checkLibrary(path);
    if (next) {
      problem = next;
      continue;
    }
    commitLibraryPointer(path);
    relaunchApp();
    app.quit();
    return;
  }
}
