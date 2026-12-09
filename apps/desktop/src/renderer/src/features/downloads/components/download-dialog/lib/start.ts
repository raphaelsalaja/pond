import type {
  DownloadRequest,
  DownloaderQueryInputs,
} from "@shared/downloader-contracts";
import { getAppHistory } from "@/shared/lib/app-router";
import {
  notify,
  TOAST_TIMEOUT_MS,
  updateNotification,
} from "@/shared/lib/toast";
import type { NotifyOptions } from "@/shared/lib/toast";
import type { ExportDestination } from "../export-options/settings";

const EXPORT_FAILED = "Pond couldn't download these files. Try again.";

interface StartInput {
  /** Links yt-dlp downloads with `request`. */
  media: Array<string>;
  /** Posts and pages Pond's importer saves as they are. */
  posts: Array<string>;
  /** Links straight to a file, saved as a new save. */
  files: Array<string>;
  request: DownloadRequest;
  label: string | null;
  /** The Folder new Saves join; the Library when null. */
  folderId?: string | null;
}

async function savePost(
  url: string,
  folderId: string | null,
): Promise<boolean> {
  try {
    const result = await window.pond.query(
      "saves.quickAdd",
      folderId ? { url, folderId } : { url },
    );
    return result.ok;
  } catch {
    return false;
  }
}

async function saveFile(
  url: string,
  folderId: string | null,
): Promise<boolean> {
  try {
    const input: DownloaderQueryInputs["downloader.exportFiles"] = {
      url,
      title: null,
      files: [url],
      destination: "library",
    };
    if (folderId) input.folderId = folderId;
    const result = await window.pond.query("downloader.exportFiles", input);
    return result.ok;
  } catch {
    return false;
  }
}

async function startMedia(
  urls: Array<string>,
  request: DownloadRequest,
  folderId: string | null,
): Promise<{ started: number; failed: number }> {
  if (urls.length === 0) return { started: 0, failed: 0 };
  try {
    const input: DownloaderQueryInputs["downloader.start"] = { urls, request };
    if (folderId) input.folderId = folderId;
    const { ids, failed } = await window.pond.query("downloader.start", input);
    return { started: ids.length, failed: failed.length };
  } catch {
    return { started: 0, failed: urls.length };
  }
}

/** Starts every link and reports them in one toast. */
export async function startLinks({
  media,
  posts,
  files,
  request,
  label,
  folderId = null,
}: StartInput) {
  const [mediaResult, saved] = await Promise.all([
    startMedia(media, request, folderId),
    Promise.all([
      ...posts.map((url) => savePost(url, folderId)),
      ...files.map((url) => saveFile(url, folderId)),
    ]),
  ]);
  const started = mediaResult.started + saved.filter(Boolean).length;
  const failed = mediaResult.failed + saved.filter((ok) => !ok).length;
  if (started === 0) {
    notify({
      id: "download-start",
      title: "Download didn't start",
      description: "Pond couldn't add this link. Try again.",
    });
    return;
  }
  notify({
    id: "download-start",
    title: started === 1 ? "Downloading" : `Downloading ${started} links`,
    ...(failed
      ? {
          description: `${failed} ${failed === 1 ? "link" : "links"} couldn't start.`,
        }
      : label
        ? { description: label }
        : {}),
    action: {
      label: "Show Downloads",
      onClick: () => getAppHistory()?.push("/downloads"),
    },
  });
}

function nameOf(path: string): string {
  return path.split("/").at(-1) ?? path;
}

interface ExportFilesInput {
  /** The page the files came from. */
  url: string;
  title: string | null;
  files: Array<string>;
  destination: ExportDestination;
  label: string;
  /** With a "library" destination, the Folder the new Save joins. */
  folderId?: string | null;
}

/** Downloads files to a save, a folder or the clipboard, with progress in one toast. */
export async function exportFiles({
  url,
  title,
  files,
  destination,
  label,
  folderId = null,
}: ExportFilesInput) {
  const id = notify({
    id: "download-export",
    title: "Downloading",
    description: label,
    timeout: 0,
  });
  const input: DownloaderQueryInputs["downloader.exportFiles"] = {
    url,
    title,
    files,
    destination,
  };
  if (folderId && destination === "library") input.folderId = folderId;
  const result = await window.pond
    .query("downloader.exportFiles", input)
    .catch(() => ({ ok: false as const, message: EXPORT_FAILED }));
  if (!result.ok) {
    updateNotification({
      id,
      title: "Download didn't finish",
      description: result.message,
      timeout: TOAST_TIMEOUT_MS,
    });
    return;
  }
  const [first] = result.paths;
  const done: NotifyOptions = {
    id,
    title:
      destination === "clipboard"
        ? "Copied to Clipboard"
        : destination === "library"
          ? "Added to Library"
          : "Downloaded",
    description:
      result.paths.length > 1
        ? `${result.paths.length} files`
        : first
          ? nameOf(first)
          : label,
    timeout: TOAST_TIMEOUT_MS,
  };
  if (destination === "file" && first) {
    done.action = {
      label: "Show in Finder",
      onClick: () =>
        void window.pond.query("downloader.reveal", { path: first }),
    };
  }
  updateNotification(done);
}
