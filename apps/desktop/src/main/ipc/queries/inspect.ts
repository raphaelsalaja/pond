import { existsSync } from "node:fs";
import { join } from "node:path";
import log from "electron-log/main.js";
import { z } from "zod";
import { messages } from "../../../shared/i18n";
import type { QueryResult } from "../../../shared/query-contracts";
import { parseRemoteFolderLink } from "../../../shared/remote-folder-link";
import {
  autoImportStatus,
  editWatchedFolders,
  startAutoImport,
} from "../../core/auto-import";
import { saveCropCopy } from "../../core/crop-copy";
import { applyImageTransformToFile } from "../../core/image-transform";
import { inSecondWindowLibrary } from "../../core/open-library";
import { getPrefs } from "../../core/prefs";
import { googleAuth, remoteFolderClient } from "../../core/remote-folders";
import { createLinkFolders } from "../../core/remote-folders/link-folders";
import {
  forgetGivenUp,
  REMOTE_CHECKPOINT_FILE,
} from "../../core/remote-folders/worker";
import {
  addWatchedFolder,
  moveWatchedFolder,
  updateWatchedFolder,
} from "../../core/watched-folders";
import { probeVideoDims } from "../../lib/video-dims";
import { libraryRoot } from "../../paths";
import { resolveSaveFilePath } from "../helpers";
import { query } from "./params";
import type { QueryHandlerMap } from "./params";

const t = messages("dialogs");

const linkFolders = createLinkFolders({
  auth: googleAuth,
  client: remoteFolderClient,
  readFolders: async () => (await getPrefs()).autoImport.folders,
  edit: editWatchedFolders,
  forgetGivenUp: (key) =>
    forgetGivenUp(join(libraryRoot(), REMOTE_CHECKPOINT_FILE), key),
  restart: startAutoImport,
  warn: (message, cause) => log.warn(message, cause),
});

export const inspectQueries = {
  "saves.cropAsCopy": query(
    z.object({
      id: z.string().min(1),
      fileIndex: z.number().int().nonnegative(),
      frameIndex: z.number().int().nonnegative().optional(),
      crop: z.object({
        x: z.number().min(0).max(1),
        y: z.number().min(0).max(1),
        w: z.number().positive().max(1),
        h: z.number().positive().max(1),
      }),
    }),
    saveCropCopy,
  ),
  "saves.mediaTiming": query(
    z.object({
      id: z.string().min(1),
      fileIndex: z.number().int().nonnegative(),
    }),
    async (params) => {
      const target = await resolveSaveFilePath(params.id, params.fileIndex);
      if (!target.ok) return { frameRate: null };
      const result = await probeVideoDims(target.path);
      return { frameRate: result?.frameRate ?? null };
    },
  ),
  "saves.applyImageTransform": query(
    z.object({
      id: z.string().min(1),
      fileIndex: z.number().int().nonnegative(),
      rotate: z
        .union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)])
        .optional(),
      flipX: z.boolean().optional(),
      flipY: z.boolean().optional(),
      crop: z
        .object({
          x: z.number().min(0).max(1),
          y: z.number().min(0).max(1),
          w: z.number().positive().max(1),
          h: z.number().positive().max(1),
        })
        .nullable()
        .optional(),
    }),
    applyImageTransformToFile,
  ),
  /** Watched folders import into the first window's Library. A second window has none. */
  "autoImport.status": async () => ({
    ...(inSecondWindowLibrary() ? { folders: [] } : await autoImportStatus()),
    googleDrive: googleAuth.available(),
  }),

  "autoImport.addLink": query(
    z.object({ link: z.string().max(2000) }),
    ({ link }) => linkFolders.add(link),
  ),

  "autoImport.cancelLink": async () => {
    linkFolders.cancelAdd();
    return { ok: true };
  },

  "autoImport.signIn": () => linkFolders.signIn(),

  "autoImport.set": query(
    z.object({
      id: z.string().min(1),
      enabled: z.boolean().optional(),
      mode: z.enum(["copy", "move"]).optional(),
      /** Blank clears the nickname. */
      label: z
        .string()
        .max(80)
        .nullable()
        .optional()
        .transform((value) =>
          value === undefined ? undefined : value?.trim() || null,
        ),
    }),
    async ({ id, ...change }): Promise<QueryResult<"autoImport.set">> => {
      const found = await editWatchedFolders((folders) =>
        updateWatchedFolder(folders, id, change),
      );
      return found ? { ok: true } : { ok: false, reason: "missing" };
    },
  ),

  "autoImport.remove": query(z.object({ id: z.string().min(1) }), ({ id }) =>
    linkFolders.remove(id),
  ),

  "autoImport.pickFolder": query(
    z.object({ id: z.string().min(1).optional() }),
    async ({ id }): Promise<QueryResult<"autoImport.pickFolder">> => {
      const { dialog, BrowserWindow } = await import("electron");
      const win = BrowserWindow.getFocusedWindow();
      const options = {
        properties: ["openDirectory" as const],
        message: t("watchFolderPrompt"),
      };
      const result = win
        ? await dialog.showOpenDialog(win, options)
        : await dialog.showOpenDialog(options);
      const path = result.filePaths[0];
      if (result.canceled || !path) {
        return { ok: false, reason: "cancelled" };
      }
      const library = libraryRoot();
      const picked = await editWatchedFolders((folders) =>
        id
          ? moveWatchedFolder(folders, id, path, { library })
          : addWatchedFolder(folders, path, { library }),
      );
      return picked.ok ? picked : { ok: false, reason: picked.reason };
    },
  ),

  "autoImport.reveal": query(
    z.object({ id: z.string().min(1) }),
    async ({ id }): Promise<QueryResult<"autoImport.reveal">> => {
      const folder = (await getPrefs()).autoImport.folders.find(
        (item) => item.id === id,
      );
      if (folder?.remote) {
        /** Only a link Pond itself wrote is opened. */
        const link = parseRemoteFolderLink(folder.path);
        if (!link) return { ok: false, reason: "missing" };
        const { shell } = await import("electron");
        await shell.openExternal(link.url);
        return { ok: true };
      }
      if (!folder || !existsSync(folder.path)) {
        return { ok: false, reason: "missing" };
      }
      const { shell } = await import("electron");
      shell.showItemInFolder(folder.path);
      return { ok: true };
    },
  ),
} satisfies QueryHandlerMap;
