import { setTimeout as sleep } from "node:timers/promises";
import { buildThemeTokens } from "@pond/theme/tokens";
import type { BrowserWindow } from "electron";
import log from "electron-log/main.js";
import { IPC } from "../../../shared/constants";
import type {
  LibrarySwitchEvent,
  LibrarySwitchTarget,
} from "../../../shared/library-switch-contracts";
import { peekRect, ZOOM_MS } from "../../../shared/library-zoom";
import type { LibraryArrival } from "../../../shared/library-zoom";
import { userError } from "../../../shared/user-error";
import {
  anyActiveMessages,
  hasActiveMessages,
  stopAllMessages,
} from "../../core/agent/chat";
import { fishMcp } from "../../core/agent/fish-mcp/live";
import { startAutoImport, stopAutoImport } from "../../core/auto-import";
import { captures } from "../../core/captures";
import { closeCombineImagesWindow } from "../../core/combine-images-window";
import { resumeMutations, suspendMutations } from "../../core/executor";
import { closeFileRingOverlay } from "../../core/file-ring-overlay";
import { downloadLibraryIndexFiles } from "../../core/library-cloud-files";
import { libraryHealthService } from "../../core/library-health";
import { readLibraryIdentity } from "../../core/library-identity";
import {
  libraryTransfersRunning,
  resumeLibraryTransfers,
  stopLibraryTransfers,
} from "../../core/library-transfers";
import { lockFirstWindowNotes } from "../../core/note-lock/session";
import { overlayLibrary } from "../../core/overlay-libraries";
import { downloadActivity } from "../../core/pipeline/download-activity";
import { createLibraryWorkCoordinator } from "../../core/pipeline/library-work-coordinator";
import type { LibraryWorkSuspension } from "../../core/pipeline/library-work-coordinator";
import {
  interruptAndDrainReconciler,
  pauseAndDrainReconciler,
  reinitializeReconciler,
  setReconcilerPaused,
} from "../../core/pipeline/reconciler-client";
import { invalidatePrefs } from "../../core/prefs";
import { closePreviewWindows } from "../../core/preview-windows";
import { closeQuickCapture } from "../../core/quick-capture-overlay";
import { dropQuickCaptureDraftOf } from "../../core/quick-capture-overlay/draft";
import { invalidateStorageSnapshot } from "../../core/storage-stats";
import {
  startStorageWatcher,
  stopStorageWatcher,
} from "../../core/storage-watcher";
import { recoverInterruptedSyncs } from "../../core/sync";
import { startLaunchSync } from "../../core/sync/launch";
import { cancelAllSyncs, inFlight } from "../../core/sync/sync-status";
import { clearUndoHistory } from "../../core/undo";
import { closeDb } from "../../db";
import { broadcast } from "../../lib/broadcast";
import { rotateBundleBackups } from "../../lib/library-config";
import {
  startLibraryBackgroundWork,
  stopLibraryBackgroundWork,
  watchLibraryFolder,
} from "../../library-services";
import { libraryWindows } from "../../library-windows";
import { invalidatePaths, resolvePaths } from "../../paths";
import { queueTrayRefresh } from "../../tray";
import { getMainWindow, resolveShellHint } from "../../window";
import { ensurePondSuffix } from "./library-location-paths";

/** Bounds how long a cancelled sync or agent reply may take to settle before its Library closes. */
const SETTLE_MS = 5000;

const libraryWork = createLibraryWorkCoordinator({
  stopAutoImport,
  stopLibraryTransfers,
  pauseAndDrainReconciler,
  interruptAndDrainReconciler,
  suspendMutations,
  resumeMutations,
  resumeLibraryTransfers,
  setReconcilerPaused,
  startAutoImport,
  warn: (message, error) => log.warn(message, error),
});

export async function suspendLibraryWork(
  mode?: LibraryWorkSuspension,
): Promise<void> {
  await libraryWork.suspend(mode);
}

export async function resumeLibraryWork(): Promise<void> {
  await libraryWork.resume();
}

export { waitForLibraryLocationChanges } from "./location-change-queue";

export async function librarySwitchTarget(
  root: string,
): Promise<LibrarySwitchTarget> {
  const identity = await readLibraryIdentity(root);
  return { name: identity.name, icon: identity.icon };
}

/** Long enough for a settled frame; a window that isn't painting never answers. */
const PEEK_TIMEOUT_MS = 300;

/** The switch on screen: when the camera started to pull back, and from which Library's card it goes on. */
let onScreen: { since: number; library: LibrarySwitchTarget } | null = null;
let arrival: LibraryArrival | null = null;

/** Read once by the reloaded window, so any later reload boots plainly. */
export function takeArrival(): LibraryArrival | null {
  const taken = arrival;
  arrival = null;
  return taken;
}

/** Lets the zoom out finish, then keeps what the reloaded window needs to carry on from the same view. */
async function settleSwitchView(win: BrowserWindow): Promise<void> {
  const current = onScreen;
  onScreen = null;
  if (!current || !win.isVisible() || win.isMinimized()) return;
  await sleep(Math.max(0, current.since + ZOOM_MS - Date.now()));
  if (win.isDestroyed()) return;
  const [width = 0, height = 0] = win.getContentSize();
  const rect = peekRect({ width, height }, win.webContents.getZoomFactor());
  const peek =
    rect.width > 0
      ? await Promise.race([
          win.webContents
            .capturePage(rect)
            .then((image) => (image.isEmpty() ? null : image.toDataURL()))
            .catch(() => null),
          sleep(PEEK_TIMEOUT_MS, null),
        ])
      : null;
  const shell = await resolveShellHint();
  const { background, foreground, accent, contrast } = shell;
  const tokens =
    background && foreground && accent
      ? buildThemeTokens({ background, foreground, accent, contrast }, "srgb")
          .tokens
      : {};
  arrival = { ...current.library, peek, shell, tokens };
}

export function announceLibrarySwitch(event: LibrarySwitchEvent): void {
  onScreen =
    event.phase === "failed"
      ? null
      : { since: onScreen?.since ?? Date.now(), library: event.library };
  /** A Library Lock Key opens only its own Library's Notes. A second window's Library keeps its own. */
  lockFirstWindowNotes();
  broadcast(IPC.librarySwitch, event);
}

/** Announces the switch, then names what it waits on while a transfer finishes. */
export function announceLibraryOpening(library: LibrarySwitchTarget): void {
  announceLibrarySwitch({
    phase: "opening",
    library,
    waiting: libraryTransfersRunning() ? "transfer" : null,
  });
}

let cloudDownload: AbortController | null = null;

/**
 * Waits for iCloud Drive to download the files a Library's index is built from, showing progress on the switch cover.
 * Returns false when the switch was cancelled.
 */
export async function downloadSwitchTarget(
  root: string,
  library: LibrarySwitchTarget,
): Promise<boolean> {
  cloudDownload?.abort();
  const controller = new AbortController();
  cloudDownload = controller;
  try {
    const result = await downloadLibraryIndexFiles({
      root,
      platform: process.platform,
      signal: controller.signal,
      onProgress: ({ downloaded, total }) => {
        if (controller.signal.aborted) return;
        announceLibrarySwitch({
          phase: "downloading",
          library,
          downloaded,
          total,
        });
      },
    });
    if (result.status === "cancelled") onScreen = null;
    return result.status !== "cancelled";
  } finally {
    if (cloudDownload === controller) cloudDownload = null;
  }
}

/** Stops a switch still waiting on iCloud Drive; the open Library stays open. */
/**
 * Refuses a folder picked in a dialog that is the Library of another window, or lies inside
 * it, before any work stops. A folder named in the call itself was checked on the way in.
 */
export async function refusePickedFolder(path: string): Promise<void> {
  const refusal = await libraryWindows.inTheWay([path, ensurePondSuffix(path)]);
  if (refusal) throw userError(refusal);
}

export function cancelLibrarySwitch(): void {
  cloudDownload?.abort();
}

async function settle(done: () => boolean): Promise<void> {
  const deadline = Date.now() + SETTLE_MS;
  while (!done() && Date.now() < deadline) {
    await sleep(50);
  }
}

/**
 * Closes the open Library's index and services, then opens the Library the pointer now names in this process.
 * @remarks Callers suspend library work and commit the pointer first.
 */
export async function reopenLibrary(): Promise<void> {
  log.info("[pond library-ops] opening library in place");
  closePreviewWindows();
  closeCombineImagesWindow();
  /** An overlay open for a second window's Library stays, with its draft. */
  if (overlayLibrary("fileRing") === null) closeFileRingOverlay();
  if (overlayLibrary("quickCapture") === null) closeQuickCapture();
  /** The first window's draft names a Folder of the Library it leaves, whoever Quick Capture opened for last. */
  dropQuickCaptureDraftOf(null);
  stopLibraryBackgroundWork();
  stopStorageWatcher();
  libraryHealthService.cancel();
  cancelAllSyncs();
  stopAllMessages();
  await Promise.all([
    settle(() => inFlight.size === 0),
    settle(() => !hasActiveMessages()),
    /** Every chat shares these connections, so they stay up for a reply in a second window. */
    anyActiveMessages()
      ? Promise.resolve()
      : fishMcp
          .closeAll()
          .catch((cause: unknown) =>
            log.warn("[pond library-ops] fish MCP close failed", cause),
          ),
  ]);

  downloadActivity.reset();
  closeDb();
  invalidatePaths();
  invalidatePrefs();
  invalidateStorageSnapshot();
  clearUndoHistory();
  resumeMutations();

  try {
    const paths = resolvePaths();
    rotateBundleBackups(paths.backupDir, [
      paths.libraryMetadata,
      paths.settingsFile,
      paths.tagsFile,
    ]);
  } catch (error) {
    log.warn("[pond library-ops] bundle backup rotation failed", error);
  }
  await reinitializeReconciler().catch((cause: unknown) =>
    log.warn("[pond library-ops] queue recovery failed", cause),
  );
  await resumeLibraryWork();
  await startStorageWatcher().catch((cause: unknown) =>
    log.warn("[pond library-ops] storage watcher failed to start", cause),
  );
  await recoverInterruptedSyncs().catch((cause: unknown) =>
    log.warn("[pond library-ops] interrupted-sync recovery failed", cause),
  );
  void captures
    .recover()
    .catch((cause: unknown) =>
      log.warn("[pond library-ops] capture recovery failed", cause),
    );
  void startLaunchSync().catch((cause: unknown) =>
    log.warn("[pond library-ops] launch sync failed to start", cause),
  );
  watchLibraryFolder();
  void startLibraryBackgroundWork().catch((cause: unknown) =>
    log.warn("[pond library-ops] library background work failed", cause),
  );
  queueTrayRefresh();

  const win = getMainWindow();
  if (win && !win.isDestroyed()) {
    await settleSwitchView(win);
    if (!win.isDestroyed()) win.webContents.reload();
  }
}
