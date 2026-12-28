import type { RemoteFolder } from "@pond/schema/db";

export type RemoteFolderTarget =
  | { kind: "icloud-album"; album: string; legacy: boolean }
  | { kind: "google-drive"; folder: string };

export interface RemoteFolderLink {
  target: RemoteFolderTarget;
  /** The link written one way, so the same album or folder always reads the same. */
  url: string;
}

/** An album from iOS 27 or later: the link Photos copies, or a browser's address with the album open. */
const ICLOUD_ALBUM =
  /^(?:photos|www)\.icloud\.com\/(?:shared\/album\/|photos\/?#\/sc,)([A-Za-z0-9_-]{25})(?:[/?#].*)?$/i;
/** An album from before iOS 27 with Public Website on. Some links carry a language before the `#`. */
const ICLOUD_LEGACY_ALBUM =
  /^(?:www\.)?icloud\.com\/sharedalbum\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?#([A-Za-z0-9]{8,40})\/?$/i;
const DRIVE_FOLDER =
  /^drive\.google\.com\/drive\/(?:u\/\d+\/)?(?:mobile\/)?folders\/([A-Za-z0-9_-]{10,100})(?:[/?#].*)?$/i;
const DRIVE_OPEN =
  /^drive\.google\.com\/open\?(?:.*&)?id=([A-Za-z0-9_-]{10,100})(?:[&#].*)?$/i;

/** The album or folder a pasted link points at, or null when it is neither. */
export function parseRemoteFolderLink(input: string): RemoteFolderLink | null {
  const link = input.trim().replace(/^https?:\/\//i, "");
  const album = ICLOUD_ALBUM.exec(link)?.[1];
  if (album) {
    return {
      target: { kind: "icloud-album", album, legacy: false },
      url: `https://photos.icloud.com/shared/album/${album}`,
    };
  }
  const legacy = ICLOUD_LEGACY_ALBUM.exec(link)?.[1];
  if (legacy) {
    return {
      target: { kind: "icloud-album", album: legacy, legacy: true },
      url: `https://www.icloud.com/sharedalbum/#${legacy}`,
    };
  }
  const folder = (DRIVE_FOLDER.exec(link) ?? DRIVE_OPEN.exec(link))?.[1];
  if (folder) {
    return {
      target: { kind: "google-drive", folder },
      url: `https://drive.google.com/drive/folders/${folder}`,
    };
  }
  return null;
}

/** One name for an album or folder wherever it is added from, so its imports are never repeated. */
export function remoteFolderKey(
  remote: RemoteFolderTarget | RemoteFolder,
): string {
  return remote.kind === "icloud-album"
    ? `icloud-album:${remote.album}`
    : `google-drive:${remote.folder}`;
}

/** Why an album or folder couldn't be read. */
export type RemoteFolderProblem =
  /** The owner hasn't opened it to anyone with the link, or to the Google account signed in. */
  | "not-public"
  | "not-found"
  /** Google needs the person to sign in again. */
  | "signed-out"
  | "unreachable"
  /** The service answered in a shape Pond doesn't know. */
  | "unreadable";
