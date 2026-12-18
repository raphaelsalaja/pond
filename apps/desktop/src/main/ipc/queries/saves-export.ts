import { basename, dirname, extname } from "node:path";
import { saves } from "@pond/schema/db";
import { desc, eq, inArray, isNull } from "drizzle-orm";
import { BrowserWindow, dialog } from "electron";
import log from "electron-log/main.js";
import { z } from "zod";
import { canConvertImageToWebp } from "../../../shared/file-format";
import { messages } from "../../../shared/i18n";
import type { QueryResult } from "../../../shared/query-contracts";
import { isAuxiliaryKind } from "../../../shared/save-file-names";
import { copyExportFile, writeExportFile } from "../../core/export-files";
import {
  availableExportPath,
  exportFilesName,
  exportSavesToEaglePackage,
  exportSavesToFolder,
  exportSavesToZip,
} from "../../core/export-saves";
import { exportSavesAsWebp } from "../../core/export-webp";
import { exportPondPackage } from "../../core/pond-package";
import {
  exportSharePage,
  loadSharePageViewer,
  resolveSharePageTarget,
  sharePageFolderName,
} from "../../core/share-page";
import { runTransferJob } from "../../core/transfer-jobs";
import { getDb } from "../../db";
import { toCsv } from "../../lib/csv";
import { decodeHeicOnMacIfNeeded } from "../../lib/heic";
import { showNativeShareMenu } from "../../lib/native-share";
import { loadSharp } from "../../lib/sharp";
import { libraryRoot } from "../../paths";
import { resolvePickedSaveFilePath, resolveSaveFilePath } from "../helpers";
import { FileIndexParam, query, StringListParam, StringParam } from "./params";
import type { QueryHandlerMap } from "./params";

const t = messages("dialogs");

const IdListParams = z.object({ ids: StringListParam });

export const savesExportQueries = {
  "saves.exportEaglePackage": query(
    IdListParams,
    async ({ ids }): Promise<QueryResult<"saves.exportEaglePackage">> => {
      const picked = await dialog.showSaveDialog({
        title: t("exportEaglePackageTitle"),
        defaultPath: `${t("packageFileName")}.eaglepack`,
        buttonLabel: t("exportButtonLabel"),
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: false, reason: "cancelled" };
      }
      try {
        const destination = picked.filePath.endsWith(".eaglepack")
          ? picked.filePath
          : `${picked.filePath}.eaglepack`;
        return {
          ok: true,
          ...(await runTransferJob(
            {
              kind: "export_eagle_package",
              origin: libraryRoot(),
              destination,
              ids,
            },
            () => exportSavesToEaglePackage(ids, destination),
          )),
        };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Eagle package export failed.",
        };
      }
    },
  ),

  "saves.exportPackage": query(
    IdListParams,
    async ({ ids }): Promise<QueryResult<"saves.exportPackage">> => {
      const picked = await dialog.showSaveDialog({
        title: t("exportPondPackageTitle"),
        defaultPath: `${t("packageFileName")}.pondpack`,
        buttonLabel: t("exportButtonLabel"),
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: false, reason: "cancelled" };
      }
      try {
        const destination = picked.filePath.endsWith(".pondpack")
          ? picked.filePath
          : `${picked.filePath}.pondpack`;
        return {
          ok: true,
          ...(await runTransferJob(
            { kind: "export_package", origin: libraryRoot(), destination, ids },
            () => exportPondPackage(ids, destination),
          )),
        };
      } catch (error) {
        return {
          ok: false,
          error:
            error instanceof Error ? error.message : "Package export failed.",
        };
      }
    },
  ),

  "saves.exportFile": query(
    z.object({ id: StringParam, fileIndex: FileIndexParam }),
    async (params): Promise<QueryResult<"saves.exportFile">> => {
      const id = params.id;
      if (!id) return { ok: false, reason: "not_found" };
      const target = await resolveSaveFilePath(id, params.fileIndex);
      if (!target.ok) return target;

      const db = await getDb();
      const rows = await db.select().from(saves).where(eq(saves.id, id));
      const row = rows[0];
      const ext = extname(target.path);
      const base = (row?.title ?? row?.id ?? "save")
        .replaceAll(/[\\/:*?"<>|]+/g, " ")
        .replaceAll(/\s+/g, " ")
        .trim()
        .slice(0, 120);
      const defaultName = `${base || "save"}${ext}`;

      try {
        const result = await dialog.showSaveDialog({
          defaultPath: defaultName,
        });
        if (result.canceled || !result.filePath) {
          return { ok: false, reason: "cancelled" };
        }
        const path = await copyExportFile(
          target.path,
          dirname(result.filePath),
          basename(result.filePath),
        );
        return { ok: true, path };
      } catch (error) {
        log.warn("[pond ipc] saves.exportFile failed", error);
        return { ok: false, reason: "internal_error" };
      }
    },
  ),

  "saves.share": query(
    z.object({ id: StringParam, fileIndex: FileIndexParam }),
    async (params, event): Promise<QueryResult<"saves.share">> => {
      const target = await resolveSaveFilePath(params.id, params.fileIndex);
      if (!target.ok) {
        return { ok: false, error: "This Save has no file to share." };
      }
      if (process.platform !== "darwin") {
        return { ok: false, error: "Share is unavailable on this system." };
      }
      try {
        const parentWindow = event
          ? BrowserWindow.fromWebContents(event.sender)
          : null;
        showNativeShareMenu(target.path, parentWindow ?? undefined);
        return { ok: true };
      } catch (error) {
        log.warn("[pond ipc] saves.share failed", error);
        return { ok: false, error: "Couldn't share this file." };
      }
    },
  ),

  "saves.exportFiles": query(
    IdListParams.extend({
      zip: z.boolean().optional(),
      fromFolders: z.boolean().optional(),
    }),
    async (params): Promise<QueryResult<"saves.exportFiles">> => {
      const ids = params.ids.filter(Boolean);
      if (ids.length === 0) {
        return { ok: false, error: "Choose Saves to export." };
      }

      const picked = await dialog.showOpenDialog({
        title: params.zip ? t("exportFilesAsZipTitle") : t("exportFilesTitle"),
        message: t("exportLocationMessage"),
        buttonLabel: t("exportButtonLabel"),
        properties: ["openDirectory", "createDirectory"],
      });
      if (picked.canceled || !picked.filePaths[0]) {
        return { ok: false, reason: "cancelled" };
      }
      const dir = picked.filePaths[0];
      const path = await availableExportPath(
        dir,
        await exportFilesName(ids, { fromFolders: params.fromFolders }),
        params.zip ? ".zip" : "",
      );

      const { exported } = await runTransferJob(
        { kind: "export_files", origin: libraryRoot(), destination: path, ids },
        () =>
          params.zip
            ? exportSavesToZip(ids, path)
            : exportSavesToFolder(ids, path),
      );
      return { ok: true, exported, dir, path };
    },
  ),

  "saves.exportWebp": query(
    IdListParams,
    async (params): Promise<QueryResult<"saves.exportWebp">> =>
      exportSavesAsWebp(params.ids.filter(Boolean), {
        async resolveSource(id) {
          const target = await resolvePickedSaveFilePath(id, (files) =>
            files.findIndex(
              (file) =>
                !isAuxiliaryKind(file.kind) && canConvertImageToWebp(file.path),
            ),
          );
          return target.ok ? target.path : null;
        },
        async pickFolder() {
          const picked = await dialog.showOpenDialog({
            title: t("exportAsWebpTitle"),
            message: t("webpLocationMessage"),
            buttonLabel: t("exportButtonLabel"),
            properties: ["openDirectory", "createDirectory"],
          });
          return picked.canceled ? null : (picked.filePaths[0] ?? null);
        },
        async convert(path) {
          const sharp = await loadSharp();
          const decoded = await decodeHeicOnMacIfNeeded(path);
          return sharp(decoded ?? path)
            .webp({ quality: 80 })
            .toBuffer();
        },
        async write(dir, name, bytes) {
          await writeExportFile(dir, name, bytes);
        },
        onFailure(id, reason) {
          log.warn("[pond ipc] exportWebp failed", id, reason);
        },
      }),
  ),

  "saves.exportSharePage": query(
    IdListParams.extend({ folderId: StringParam, savedViewId: StringParam }),
    async (params): Promise<QueryResult<"saves.exportSharePage">> => {
      const ids = params.ids.filter(Boolean);
      if (ids.length === 0) {
        return { ok: false, error: "Choose Saves to export." };
      }
      const target = {
        ids,
        folderId: params.folderId || undefined,
        savedViewId: params.savedViewId || undefined,
      };
      try {
        const viewer = await loadSharePageViewer();
        const { title } = await resolveSharePageTarget(target);
        const picked = await dialog.showOpenDialog({
          title: t("exportSharePageTitle"),
          message: t("sharePageLocationMessage"),
          buttonLabel: t("exportButtonLabel"),
          properties: ["openDirectory", "createDirectory"],
        });
        if (picked.canceled || !picked.filePaths[0]) {
          return { ok: false, reason: "cancelled" };
        }
        const destination = await availableExportPath(
          picked.filePaths[0],
          sharePageFolderName(title),
        );
        const result = await runTransferJob(
          {
            kind: "export_share_page",
            origin: libraryRoot(),
            destination,
            ids,
            folderId: target.folderId,
            savedViewId: target.savedViewId,
          },
          () =>
            exportSharePage({
              target,
              destination,
              libraryRoot: libraryRoot(),
              viewer,
            }),
        );
        return { ok: true, ...result };
      } catch (error) {
        /** Cancelling from Downloads stops the job; it isn't a failure to report. */
        if (error instanceof Error && error.name === "TransferCancelledError") {
          return { ok: false, reason: "cancelled" };
        }
        log.warn("[pond ipc] saves.exportSharePage failed", error);
        return {
          ok: false,
          error:
            error instanceof Error
              ? error.message
              : "Couldn't export the Share Page.",
        };
      }
    },
  ),

  "saves.exportCsv": query(
    IdListParams,
    async (params): Promise<QueryResult<"saves.exportCsv">> => {
      const ids = params.ids.filter(Boolean);

      const db = await getDb();
      const rows =
        ids.length > 0
          ? await db.select().from(saves).where(inArray(saves.id, ids))
          : await db
              .select()
              .from(saves)
              .where(isNull(saves.deletedAt))
              .orderBy(desc(saves.savedAt));

      const columns = [
        "id",
        "source",
        "url",
        "title",
        "author",
        "description",
        "notes",
        "tags",
        "mediaType",
        "width",
        "height",
        "fileSize",
        "status",
        "savedAt",
      ];
      const records = rows.map((r) => [
        r.id,
        r.source,
        r.url,
        r.title,
        r.author,
        r.description,
        r.notes,
        r.tags,
        r.mediaType,
        r.width,
        r.height,
        r.fileSize,
        r.status,
        r.savedAt ? new Date(r.savedAt).toISOString() : "",
      ]);
      const csv = toCsv(records, columns);

      const picked = await dialog.showSaveDialog({
        defaultPath: "pond-export.csv",
        filters: [{ name: "CSV", extensions: ["csv"] }],
      });
      if (picked.canceled || !picked.filePath) {
        return { ok: false, reason: "cancelled" };
      }
      const path = await writeExportFile(
        dirname(picked.filePath),
        basename(picked.filePath),
        csv,
      );
      return { ok: true, count: rows.length, path };
    },
  ),
} satisfies QueryHandlerMap;
