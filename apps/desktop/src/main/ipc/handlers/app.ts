import { userInfo } from "node:os";
import type { Transaction } from "@pond/schema/tx";
import { app, ipcMain, shell } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { IPC } from "../../../shared/constants";
import { getLocale } from "../../../shared/i18n";
import { executeBatch, executeTransaction } from "../../core/executor";
import { currentLibraryId } from "../../core/prefs-scope";
import {
  canRedo,
  canUndo,
  recordBatchForUndo,
  recordForUndo,
  redoLatest,
  redoStep,
  undoLatest,
  undoStep,
} from "../../core/undo";
import { hasUserTitle } from "../../core/user-metadata";
import { openSavedFile } from "../../lib/open-saved-file";
import {
  besideLibraryOfWindow,
  mediaKeyOfLibrary,
} from "../../lib/window-libraries";
import { getMainWindow } from "../../window";
import { resolveSaveFilePath, libraryHandle } from "../helpers";
import { takeArrival } from "../queries/library-location-runtime";
import { assertRendererTransactions } from "../renderer-transactions";

const UndoStepIdSchema = z.string().min(1).max(64);

export function registerAppHandlers(): void {
  ipcMain.on(IPC.libraryId, (event) => {
    try {
      event.returnValue =
        besideLibraryOfWindow(event.sender.id) ?? currentLibraryId();
    } catch {
      event.returnValue = "unbound";
    }
  });
  ipcMain.on(IPC.mediaLibrary, (event) => {
    const beside = besideLibraryOfWindow(event.sender.id);
    event.returnValue = beside === undefined ? null : mediaKeyOfLibrary(beside);
  });
  ipcMain.on(IPC.interfaceLocale, (event) => {
    event.returnValue = getLocale();
  });
  ipcMain.on(IPC.libraryArrival, (event) => {
    event.returnValue =
      event.sender === getMainWindow()?.webContents ? takeArrival() : null;
  });
  libraryHandle(IPC.appInfo, () => {
    let username = "Pond";
    try {
      const raw = userInfo().username;
      if (raw) {
        username = raw
          .split(/[._-]/)
          .filter(Boolean)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
          .join(" ");
      }
    } catch {
      /** `userInfo` throws for a user with no passwd entry; the default name stands. */
    }
    return {
      name: "pond",
      version: app.getVersion(),
      platform: process.platform,
      arch: process.arch,
      username,
      isPackaged: app.isPackaged,
    };
  });

  libraryHandle(IPC.tx, async (_, tx: Transaction) => {
    assertRendererTransactions([tx]);
    if (
      tx.kind === "update" &&
      tx.model === "save" &&
      tx.patch.title !== undefined &&
      !tx.titleLock
    ) {
      tx.titleLock = { before: hasUserTitle(tx.id), after: true };
    }
    const action = await executeTransaction(tx);
    recordForUndo(tx);
    return action;
  });

  libraryHandle(IPC.txBatch, async (_, txs: Array<Transaction>) => {
    assertRendererTransactions(txs);
    for (const tx of txs) {
      if (
        tx.kind === "update" &&
        tx.model === "save" &&
        tx.patch.title !== undefined &&
        !tx.titleLock
      ) {
        tx.titleLock = { before: hasUserTitle(tx.id), after: true };
      }
    }
    const actions = await executeBatch(txs);
    recordBatchForUndo(txs);
    return actions;
  });

  libraryHandle(IPC.undo, async () => ({
    ...(await undoLatest()),
    canUndo: canUndo(),
    canRedo: canRedo(),
  }));

  libraryHandle(IPC.redo, async () => ({
    ...(await redoLatest()),
    canUndo: canUndo(),
    canRedo: canRedo(),
  }));

  libraryHandle(IPC.undoStep, async (_, step: string) => {
    const outcome = await undoStep(UndoStepIdSchema.parse(step));
    return { outcome, canUndo: canUndo(), canRedo: canRedo() };
  });

  libraryHandle(IPC.redoStep, async (_, step: string) => {
    const outcome = await redoStep(UndoStepIdSchema.parse(step));
    return { outcome, canUndo: canUndo(), canRedo: canRedo() };
  });

  libraryHandle(IPC.openExternal, async (_, url: string) => {
    try {
      const parsed = new URL(String(url));
      /** mailto opens Mail. Other non-http schemes are an RCE vector via openExternal. */
      if (
        parsed.protocol !== "http:" &&
        parsed.protocol !== "https:" &&
        parsed.protocol !== "mailto:"
      ) {
        throw new Error(`refused to open URL: ${parsed.protocol}`);
      }
      await shell.openExternal(parsed.toString());
      return { ok: true };
    } catch (error) {
      log.warn("[pond ipc] openExternal failed", error);
      return { ok: false };
    }
  });

  libraryHandle(IPC.setDefaultMarkdownApp, async () => {
    /** The default-app helper is a rare one-way action, so it stays out of the startup graph. */
    const { setPondAsDefaultMarkdownApp } =
      await import("../../core/default-markdown-app");
    return setPondAsDefaultMarkdownApp();
  });

  libraryHandle(IPC.openExtensionSettings, async () => {
    try {
      await shell.openExternal(
        "x-apple.systempreferences:com.apple.LoginItems-Settings.extension",
      );
      return { ok: true as const };
    } catch (error) {
      log.warn("[pond ipc] openExtensionSettings failed", error);
      return { ok: false as const };
    }
  });

  libraryHandle(IPC.revealSave, async (_, id: string, fileIndex?: number) => {
    const target = await resolveSaveFilePath(id, fileIndex);
    if (!target.ok) return target;
    shell.showItemInFolder(target.path);
    return { ok: true as const };
  });

  libraryHandle(IPC.openSaveFile, async (_, id: string, fileIndex?: number) => {
    const target = await resolveSaveFilePath(id, fileIndex);
    if (!target.ok) return target;
    const err = await openSavedFile(target.path, shell);
    if (err) {
      log.warn("[pond ipc] openSaveFile failed", err);
      return { ok: false as const, reason: err };
    }
    return { ok: true as const };
  });
}
