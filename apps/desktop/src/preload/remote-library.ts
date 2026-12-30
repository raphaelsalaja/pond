import { contextBridge, ipcRenderer } from "electron";
import type { RemoteLibraryApi } from "../shared/remote-library-contracts";

/** Sandboxed preloads can't require sibling chunks, so channels are inlined instead of imported from the shared contract. */
const REMOTE_LIBRARY_IPC = {
  state: "pond:remote-library-state",
  connect: "pond:remote-library-connect",
  disconnect: "pond:remote-library-disconnect",
  list: "pond:remote-library-list",
  search: "pond:remote-library-search",
  thumbnail: "pond:remote-library-thumbnail",
  text: "pond:remote-library-text",
  save: "pond:remote-library-save",
  editTags: "pond:remote-library-edit-tags",
  edit: "pond:remote-library-edit",
  editMany: "pond:remote-library-edit-many",
  folders: "pond:remote-library-folders",
  createFolder: "pond:remote-library-create-folder",
  organize: "pond:remote-library-organize",
  tags: "pond:remote-library-tags",
  browse: "pond:remote-library-browse",
  views: "pond:remote-library-views",
  openUrl: "pond:remote-library-open-url",
} as const;

const api: RemoteLibraryApi = {
  state: () => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.state),
  connect: (input) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.connect, input),
  disconnect: () => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.disconnect),
  list: (offset, limit) =>
    ipcRenderer.invoke(REMOTE_LIBRARY_IPC.list, { offset, limit }),
  search: (query) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.search, { query }),
  thumbnail: (id) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.thumbnail, { id }),
  text: (id) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.text, { id }),
  save: (url) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.save, { url }),
  editTags: (input) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.editTags, input),
  edit: (input) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.edit, input),
  editMany: (input) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.editMany, input),
  folders: () => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.folders),
  createFolder: (name) =>
    ipcRenderer.invoke(REMOTE_LIBRARY_IPC.createFolder, { name }),
  organize: (input) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.organize, input),
  tags: () => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.tags),
  browse: (scope) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.browse, scope),
  views: () => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.views),
  openUrl: (url) => ipcRenderer.invoke(REMOTE_LIBRARY_IPC.openUrl, { url }),
};

contextBridge.exposeInMainWorld("pondRemoteLibrary", api);
