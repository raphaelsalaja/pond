import { createContext, use } from "react";
import { pondFileUrl } from "@/features/saves/lib/media/url";
import type { Save } from "@/features/saves/types";

/** The Save whose folder a Note's relative links point into. */
export const NoteFolderContext = createContext<Pick<
  Save,
  "id" | "files"
> | null>(null);

const SCHEME = /^[a-z][a-z\d+.-]*:/i;

/** A link to a file stored beside the Note, such as `Pasted%20Image.png`. */
export function isNoteFolderPath(href: string): boolean {
  return (
    href.length > 0 &&
    !SCHEME.test(href) &&
    !href.startsWith("/") &&
    !href.startsWith("#") &&
    !href.startsWith("\\")
  );
}

/** The file a note-folder link names, as the Save's folder stores it. */
export function noteFolderPath(href: string): string {
  const path = href.replace(/^\.\//, "").split(/[?#]/, 1)[0] ?? "";
  try {
    return decodeURI(path);
  } catch {
    return path;
  }
}

/** Markdown keeps spaces out of a link, so a stored path is written with `%20`. */
export function noteFolderHref(path: string): string {
  return encodeURI(path);
}

/** Where the viewer loads a Note link from: the Save's folder for relative paths, the link itself otherwise. */
export function useNoteHref(href: string): string {
  const save = use(NoteFolderContext);
  if (!save || !isNoteFolderPath(href)) return href;
  return pondFileUrl(save.id, noteFolderPath(href));
}

/** Opens a linked file: one in the Note's folder through Open With, anything else in its own app. */
export function useOpenNoteLink(): (href: string) => void {
  const save = use(NoteFolderContext);
  return (href) => {
    if (save && isNoteFolderPath(href)) {
      const path = noteFolderPath(href);
      const fileIndex = save.files.findIndex((file) => file.path === path);
      if (fileIndex >= 0) {
        void window.pond.query("saves.openWith", { ids: [save.id], fileIndex });
        return;
      }
    }
    void window.pond.openExternal(href);
  };
}
