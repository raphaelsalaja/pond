import { existsSync } from "node:fs";
import { sep as pathSep, resolve as resolvePath } from "node:path";
import { saves } from "@pond/schema/db";
import { eq, inArray } from "drizzle-orm";
import type { IpcMain, IpcMainInvokeEvent } from "electron";
// oxlint-disable-next-line import/no-namespace -- the plain Node MCP server loads an empty `electron` module, so a named import would fail to link there
import * as electron from "electron";
import log from "electron-log/main.js";
import { POND_PROTOCOL } from "../../shared/constants";
import type { ReasonResult } from "../../shared/query-contracts-shared";
import { isAuxiliaryKind, POSTER_KIND } from "../../shared/save-file-names";
import type { SaveFileFailure } from "../../shared/saves-contracts-shared";
import { inSenderLibrary } from "../core/window-library";
import { outsideLibrary } from "../database/guest";
import { getDb } from "../db";
import { labelWork } from "../lib/main-thread-work";
import { canonicalPondSaveId } from "../lib/pond-url";
import { isPondPageUrl } from "../lib/trusted-url";
import { saveFile, savesRoot } from "../paths";
import { refuseChannelInSecondWindow } from "./second-window-access";
import { toWireSave } from "./wire";

export function isTrustedSender(event: {
  senderFrame?: { url: string } | null;
}): boolean {
  return isPondPageUrl(event.senderFrame?.url ?? "");
}

function isInsideLibrary(absolute: string): boolean {
  const root = resolvePath(savesRoot());
  return absolute === root || absolute.startsWith(root + pathSep);
}

export function safeHandle<Args extends Array<unknown>, R>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => R,
  bus: IpcMain = electron.ipcMain,
): void {
  bus.handle(channel, (event: IpcMainInvokeEvent, ...args: Args) => {
    if (!isTrustedSender(event)) {
      log.warn(
        "[pond ipc] rejected untrusted sender",
        channel,
        event.senderFrame?.url ?? "<no url>",
      );
      throw new Error("untrusted sender");
    }
    /** A call starts in no Library; a Library channel then enters the one the window shows. */
    return outsideLibrary(() =>
      labelWork(`ipc:${channel}`, () => handler(event, ...args)),
    );
  });
}

/** What a call says of the window it came from. */
interface WindowCall {
  sender: { id: number };
}

/** Makes `handler` run in the Library the calling window shows, so a call still running when another opens stays where it started. */
export function inWindowLibrary<
  Call extends WindowCall,
  Args extends Array<unknown>,
  R,
>(
  handler: (event: Call, ...args: Args) => R | Promise<R>,
): (event: Call, ...args: Args) => Promise<R> {
  return (event, ...args) =>
    inSenderLibrary<R>(event.sender.id, async () => handler(event, ...args));
}

/** `safeHandle` for a channel that reads or edits the Library. */
export function libraryHandle<Args extends Array<unknown>, R>(
  channel: string,
  handler: (event: IpcMainInvokeEvent, ...args: Args) => R | Promise<R>,
  bus: IpcMain = electron.ipcMain,
): void {
  const inLibrary = inWindowLibrary(handler);
  safeHandle(
    channel,
    (event, ...args: Args) => {
      refuseChannelInSecondWindow(event.sender.id, channel);
      return inLibrary(event, ...args);
    },
    bus,
  );
}

type SaveFileRef = { kind: string; path: string };

export async function resolveSaveFilePath(
  id: string,
  fileIndex: number | undefined,
): Promise<ReasonResult<SaveFileFailure, { path: string }>> {
  return resolveSaveFile(id, (files) => resolveRowFile(id, files, fileIndex));
}

/** Resolves the file `pick` chooses from the Save's files. A picked poster is allowed, so a video can be read through its frame; other auxiliary files are still refused. */
export async function resolvePickedSaveFilePath(
  id: string,
  pick: (files: ReadonlyArray<SaveFileRef>) => number,
): Promise<ReasonResult<SaveFileFailure, { path: string }>> {
  return resolveSaveFile(id, (files) =>
    resolveRowFile(id, files, pick(files), { allowPoster: true }),
  );
}

async function resolveSaveFile(
  id: string,
  resolveFile: (
    files: ReadonlyArray<SaveFileRef>,
  ) => ReasonResult<SaveFileFailure, { path: string }>,
): Promise<ReasonResult<SaveFileFailure, { path: string }>> {
  try {
    const db = await getDb();
    const rows = await db.select().from(saves).where(eq(saves.id, id));
    const row = rows[0];
    if (!row) return { ok: false, reason: "not_found" };

    return resolveFile(toWireSave(row).files ?? []);
  } catch (error) {
    log.warn("[pond ipc] resolveSaveFilePath failed", error);
    return { ok: false, reason: "not_found" };
  }
}

function resolveRowFile(
  id: string,
  files: ReadonlyArray<SaveFileRef>,
  fileIndex: number | undefined,
  options: { allowPoster?: boolean } = {},
): ReasonResult<SaveFileFailure, { path: string }> {
  if (files.length === 0) return { ok: false, reason: "no_files" };
  const file = files[fileIndex ?? 0];
  if (!file) return { ok: false, reason: "out_of_range" };
  const allowed = options.allowPoster === true && file.kind === POSTER_KIND;
  if (isAuxiliaryKind(file.kind) && !allowed) {
    return { ok: false, reason: "auxiliary_file" };
  }
  const absolute = resolvePath(saveFile(id, file.path));
  if (!isInsideLibrary(absolute)) {
    log.warn("[pond ipc] refused path outside library", { id, absolute });
    return { ok: false, reason: "unsafe_path" };
  }
  if (!existsSync(absolute)) return { ok: false, reason: "missing" };
  return { ok: true, path: absolute };
}

export function resolveOriginalFilePaths(
  id: string,
  files: ReadonlyArray<SaveFileRef>,
): Array<string> {
  return files.flatMap((_, index) => {
    const target = resolveRowFile(id, files, index);
    return target.ok ? [target.path] : [];
  });
}

export interface SaveDragFile {
  id: string;
  path: string;
  preview: string | null;
}

const PREVIEW_KINDS = ["thumbnail", "poster"];

/** One query for the whole selection, each save resolving its own file index. */
export async function resolveSaveDragFiles(
  requests: ReadonlyArray<{ id: string; fileIndex: number }>,
): Promise<Array<SaveDragFile>> {
  if (requests.length === 0) {
    return [];
  }
  const db = await getDb();
  const rows = await db
    .select()
    .from(saves)
    .where(
      inArray(
        saves.id,
        requests.map((request) => request.id),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, toWireSave(row)]));
  return requests.flatMap(({ id, fileIndex }) => {
    const files = byId.get(id)?.files ?? [];
    const target = resolveRowFile(id, files, fileIndex);
    if (!target.ok) return [];
    const dragged = files[fileIndex];
    const previewFile =
      PREVIEW_KINDS.map((kind) =>
        files.find((file) => file.kind === kind),
      ).find(Boolean) ??
      (dragged?.mimeType?.startsWith("image/") ? dragged : undefined);
    const preview = previewFile
      ? resolvePath(saveFile(id, previewFile.path))
      : null;
    return [
      {
        id,
        path: target.path,
        preview: preview && isInsideLibrary(preview) ? preview : null,
      },
    ];
  });
}

export function resolvePondSavePath(
  src: string,
): { saveId: string; path: string } | null {
  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return null;
  }
  if (url.protocol !== `${POND_PROTOCOL}:`) return null;
  const saveId = canonicalPondSaveId(url.hostname);
  const file = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!saveId || !file) return null;
  const absolute = resolvePath(saveFile(saveId, file));
  if (!isInsideLibrary(absolute)) {
    log.warn("[pond ipc] refused pond URL outside library", { src, absolute });
    return null;
  }
  if (!existsSync(absolute)) return null;
  return { saveId, path: absolute };
}
