import { mediaHost, splitMediaHost } from "../../shared/media-library";
import { visitedLibrary } from "../database/guest";
import { mediaKeyOfLibrary } from "./window-libraries";

/**
 * `new URL` lowercases a host, but save ids are upper-case ULIDs and the
 * matching `.info` directory keeps that case. macOS and Windows hide the
 * mismatch with case-insensitive filesystems; Linux returns ENOENT, so every
 * id derived from a `pond://` host is restored to its stored spelling.
 */
export function canonicalPondSaveId(host: string): string {
  return splitMediaHost(host).host.toUpperCase();
}

/**
 * The host of a `pond://` file address made by code running in a Library: a Library shown
 * beside the first one adds its key, so its windows read the file from it.
 */
export function pondMediaHost(host: string): string {
  const visited = visitedLibrary()?.library.id;
  return mediaHost(
    host,
    visited === undefined ? null : mediaKeyOfLibrary(visited),
  );
}
