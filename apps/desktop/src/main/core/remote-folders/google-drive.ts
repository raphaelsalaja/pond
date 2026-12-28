import { z } from "zod";
import {
  RemoteFolderError,
  remoteParse,
  remoteRequest,
  safeFileName,
} from "./types";
import type { RemoteFetch, RemoteFolderClient, RemoteItem } from "./types";

/** A Google Drive folder read through the Drive API as the person who signed in. */

const API = "https://www.googleapis.com/drive/v3";
const API_HOST = /^www\.googleapis\.com$/;
/** A file can be handed on to another of Google's download servers. */
const DOWNLOAD_HOST =
  /^(?:[a-z0-9-]+\.)+(?:googleapis|googleusercontent)\.com$/;
const FOLDER_TYPE = "application/vnd.google-apps.folder";
/** Docs, Sheets, shortcuts and the like have no file to download. */
const GOOGLE_TYPE = "application/vnd.google-apps.";
const MAX_DEPTH = 8;
const MAX_ITEMS = 5000;
const MAX_PAGES = 50;

const DriveFile = z.object({
  id: z.string().min(1),
  name: z.string().catch(""),
  mimeType: z.string().catch(""),
  md5Checksum: z.string().optional(),
  modifiedTime: z.string().optional(),
});

const DriveList = z.object({
  nextPageToken: z.string().optional(),
  files: z.array(z.unknown()).catch([]),
});

export interface DriveAuth {
  accessToken(options?: { fresh?: boolean }): Promise<string>;
}

export function googleDriveClient(
  target: { folder: string },
  auth: DriveAuth,
  fetcher: RemoteFetch = fetch,
): RemoteFolderClient {
  async function get<Schema extends z.ZodType>(
    path: string,
    schema: Schema,
  ): Promise<z.output<Schema>> {
    let response = await remoteRequest(fetcher, `${API}${path}`, API_HOST, {
      headers: { Authorization: `Bearer ${await auth.accessToken()}` },
    });
    /** A token Google ended early gets one new try before the sign-in counts as gone. */
    if (response.status === 401) {
      response = await remoteRequest(fetcher, `${API}${path}`, API_HOST, {
        headers: {
          Authorization: `Bearer ${await auth.accessToken({ fresh: true })}`,
        },
      });
    }
    if (response.status === 401) throw new RemoteFolderError("signed-out");
    if (response.status === 404) throw new RemoteFolderError("not-found");
    if (response.status === 403) throw new RemoteFolderError("not-public");
    if (!response.ok) throw new RemoteFolderError("unreachable");
    return remoteParse(response, schema);
  }

  async function folder(): Promise<z.infer<typeof DriveFile>> {
    const file = await get(
      `/files/${encodeURIComponent(target.folder)}?fields=id,name,mimeType&supportsAllDrives=true`,
      DriveFile,
    );
    if (file.mimeType !== FOLDER_TYPE) throw new RemoteFolderError("not-found");
    return file;
  }

  async function children(
    id: string,
  ): Promise<Array<z.infer<typeof DriveFile>>> {
    const files: Array<z.infer<typeof DriveFile>> = [];
    let pageToken: string | undefined;
    for (let page = 0; page < MAX_PAGES; page += 1) {
      const params = new URLSearchParams({
        q: `'${id.replaceAll(/['\\]/g, "")}' in parents and trashed = false`,
        fields:
          "nextPageToken,files(id,name,mimeType,md5Checksum,modifiedTime)",
        pageSize: "1000",
        orderBy: "createdTime",
        supportsAllDrives: "true",
        includeItemsFromAllDrives: "true",
      });
      if (pageToken) params.set("pageToken", pageToken);
      const answer = await get(`/files?${params}`, DriveList);
      for (const entry of answer.files) {
        const file = DriveFile.safeParse(entry);
        if (file.success) files.push(file.data);
      }
      pageToken = answer.nextPageToken;
      if (!pageToken) break;
    }
    return files;
  }

  function item(file: z.infer<typeof DriveFile>): RemoteItem {
    return {
      id: file.id,
      version: file.md5Checksum ?? file.modifiedTime ?? "",
      name: safeFileName(file.name, file.id),
      download: async () => ({
        url: `${API}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`,
        hosts: DOWNLOAD_HOST,
        headers: { Authorization: `Bearer ${await auth.accessToken()}` },
      }),
    };
  }

  return {
    async describe() {
      return { name: (await folder()).name || null };
    },
    /** Folders inside the folder count too, as they do for a folder on disk. */
    async list() {
      const root = await folder();
      const items: Array<RemoteItem> = [];
      let level = [root.id];
      for (let depth = 0; depth < MAX_DEPTH && level.length > 0; depth += 1) {
        const next: Array<string> = [];
        for (const id of level) {
          for (const file of await children(id)) {
            if (file.mimeType === FOLDER_TYPE) next.push(file.id);
            else if (!file.mimeType.startsWith(GOOGLE_TYPE)) {
              items.push(item(file));
            }
            if (items.length >= MAX_ITEMS) {
              return { name: root.name || null, items };
            }
          }
        }
        level = next;
      }
      return { name: root.name || null, items };
    },
  };
}
