import { BrowserWindow, nativeTheme, shell } from "electron";
import type { IpcMainInvokeEvent } from "electron";
import { messages } from "../../shared/i18n";
import {
  REMOTE_LIBRARY_IPC,
  REMOTE_EDIT_LIMITS_ERROR,
  REMOTE_FOLDER_NAME_ERROR,
  REMOTE_BULK_LIMITS_ERROR,
  REMOTE_ORGANIZE_LIMITS_ERROR,
  RemoteBulkEditInputSchema,
  REMOTE_SCOPE_ERROR,
  RemoteScopeSchema,
  RemoteCreateFolderInputSchema,
  RemoteOrganizeInputSchema,
  REMOTE_TAG_LIMITS_ERROR,
  RemoteConnectInputSchema,
  RemoteEditInputSchema,
  RemoteEditTagsInputSchema,
  RemoteEnqueueInputSchema,
  RemotePageInputSchema,
  RemoteSaveIdInputSchema,
  RemoteSearchInputSchema,
} from "../../shared/remote-library-contracts";
import { safeHandle } from "../ipc/helpers";
import { deleteSecret, getSecret, setSecret } from "../keychain";
import { lockRendererZoom } from "../lib/lock-renderer-zoom";
import { resolveMainOut, resolvePreload } from "../lib/resolve-preload";
import { createServerStore } from "./connection";
import { createRemoteSession, linkToSave } from "./session";

const t = messages("dialogs");

const WIDTH = 1040;
const HEIGHT = 720;

const session = createRemoteSession({
  store: createServerStore({ getSecret, setSecret, deleteSecret }),
});

let current: BrowserWindow | null = null;
let handlersRegistered = false;

function fromWindow(event: IpcMainInvokeEvent): void {
  if (
    !current ||
    current.isDestroyed() ||
    current.webContents.id !== event.sender.id
  ) {
    throw new Error("Not the Remote Library window");
  }
}

function registerHandlers(): void {
  if (handlersRegistered) return;
  handlersRegistered = true;
  safeHandle(REMOTE_LIBRARY_IPC.state, (event) => {
    fromWindow(event);
    return session.state();
  });
  safeHandle(REMOTE_LIBRARY_IPC.connect, (event, raw) => {
    fromWindow(event);
    const input = RemoteConnectInputSchema.safeParse(raw);
    if (!input.success) {
      return { ok: false, error: "Enter the server's address and token." };
    }
    return session.connect(input.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.disconnect, (event) => {
    fromWindow(event);
    return session.disconnect();
  });
  safeHandle(REMOTE_LIBRARY_IPC.list, (event, raw) => {
    fromWindow(event);
    const page = RemotePageInputSchema.parse(raw);
    return session.list(page.offset, page.limit);
  });
  safeHandle(REMOTE_LIBRARY_IPC.search, (event, raw) => {
    fromWindow(event);
    return session.search(RemoteSearchInputSchema.parse(raw).query);
  });
  safeHandle(REMOTE_LIBRARY_IPC.thumbnail, (event, raw) => {
    fromWindow(event);
    return session.thumbnail(RemoteSaveIdInputSchema.parse(raw).id);
  });
  safeHandle(REMOTE_LIBRARY_IPC.text, (event, raw) => {
    fromWindow(event);
    return session.text(RemoteSaveIdInputSchema.parse(raw).id);
  });
  safeHandle(REMOTE_LIBRARY_IPC.save, (event, raw) => {
    fromWindow(event);
    return session.save(RemoteEnqueueInputSchema.parse(raw).url);
  });
  safeHandle(REMOTE_LIBRARY_IPC.editTags, (event, raw) => {
    fromWindow(event);
    const input = RemoteEditTagsInputSchema.safeParse(raw);
    if (!input.success) return { ok: false, error: REMOTE_TAG_LIMITS_ERROR };
    return session.editTags(input.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.edit, (event, raw) => {
    fromWindow(event);
    const input = RemoteEditInputSchema.safeParse(raw);
    if (!input.success) return { ok: false, error: REMOTE_EDIT_LIMITS_ERROR };
    return session.edit(input.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.editMany, (event, raw) => {
    fromWindow(event);
    const input = RemoteBulkEditInputSchema.safeParse(raw);
    if (!input.success) return { ok: false, error: REMOTE_BULK_LIMITS_ERROR };
    return session.editMany(input.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.folders, (event) => {
    fromWindow(event);
    return session.folders();
  });
  safeHandle(REMOTE_LIBRARY_IPC.createFolder, (event, raw) => {
    fromWindow(event);
    const input = RemoteCreateFolderInputSchema.safeParse(raw);
    if (!input.success) return { ok: false, error: REMOTE_FOLDER_NAME_ERROR };
    return session.createFolder(input.data.name);
  });
  safeHandle(REMOTE_LIBRARY_IPC.views, (event) => {
    fromWindow(event);
    return session.views();
  });
  safeHandle(REMOTE_LIBRARY_IPC.browse, (event, raw) => {
    fromWindow(event);
    const scope = RemoteScopeSchema.safeParse(raw);
    if (!scope.success) return { ok: false, error: REMOTE_SCOPE_ERROR };
    return session.browse(scope.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.tags, (event) => {
    fromWindow(event);
    return session.tags();
  });
  safeHandle(REMOTE_LIBRARY_IPC.organize, (event, raw) => {
    fromWindow(event);
    const input = RemoteOrganizeInputSchema.safeParse(raw);
    if (!input.success) {
      return { ok: false, error: REMOTE_ORGANIZE_LIMITS_ERROR };
    }
    return session.organize(input.data);
  });
  safeHandle(REMOTE_LIBRARY_IPC.openUrl, async (event, raw) => {
    fromWindow(event);
    const url = linkToSave(RemoteEnqueueInputSchema.parse(raw).url);
    if (url) await shell.openExternal(url);
  });
}

/** Opens, or brings forward, the window that browses a Pond server's Library. */
export function openRemoteLibraryWindow(): void {
  if (current && !current.isDestroyed()) {
    if (current.isMinimized()) current.restore();
    current.show();
    current.focus();
    return;
  }
  registerHandlers();
  const isMac = process.platform === "darwin";
  const win = new BrowserWindow({
    title: t("remoteLibraryWindowTitle"),
    width: WIDTH,
    height: HEIGHT,
    minWidth: 560,
    minHeight: 420,
    show: false,
    autoHideMenuBar: true,
    titleBarStyle: isMac ? "hiddenInset" : "default",
    trafficLightPosition: isMac ? { x: 16, y: 15 } : undefined,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#000000" : "#ffffff",
    webPreferences: {
      preload: resolvePreload("remote-library.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  current = win;
  lockRendererZoom(win.webContents);
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (event) => event.preventDefault());
  win.once("ready-to-show", () => {
    win.show();
    win.focus();
  });
  win.once("closed", () => {
    if (current === win) current = null;
  });

  const devUrl = process.env.ELECTRON_RENDERER_URL;
  void (
    devUrl
      ? win.loadURL(new URL("remote-library.html", `${devUrl}/`).toString())
      : win.loadFile(resolveMainOut("../renderer/remote-library.html"))
  ).catch(() => {
    if (!win.isDestroyed()) win.destroy();
  });
}
