export const IMPORT_ORIGINS = [
  "eagle",
  "mymind",
  "zotero",
  "bookmarks",
  "data-export",
  "pond-package",
  "files",
  "clipboard",
  "watched-folder",
  "iphone",
] as const;
export type ImportOrigin = (typeof IMPORT_ORIGINS)[number];

export const IMPORT_ORIGIN_LABELS = {
  eagle: "Eagle",
  mymind: "mymind",
  zotero: "Zotero",
  bookmarks: "Bookmarks",
  "data-export": "Data Export",
  "pond-package": "Pond Package",
  files: "Files",
  clipboard: "Clipboard",
  "watched-folder": "Watched Folder",
  iphone: "iPhone",
} satisfies Record<ImportOrigin, string>;

/** Source id prefixes importers wrote before saves recorded their origin. */
export const LEGACY_IMPORT_PREFIXES = [
  ["eagle:", "eagle"],
  ["mymind:", "mymind"],
  ["mymind-file:", "mymind"],
  ["pondpack:", "pond-package"],
  ["auto:", "watched-folder"],
] as const satisfies ReadonlyArray<readonly [string, ImportOrigin]>;

export function toImportOrigin(
  value: string | null | undefined,
): ImportOrigin | null {
  return IMPORT_ORIGINS.find((origin) => origin === value) ?? null;
}

export function legacyImportOrigin(save: {
  source: string;
  sourceId: string;
}): ImportOrigin | null {
  if (save.source !== "local") return null;
  for (const [prefix, origin] of LEGACY_IMPORT_PREFIXES)
    if (save.sourceId.startsWith(prefix)) return origin;
  return null;
}

/** Origins whose files come straight from the user's disk, so a file's own creation date is the Save's original date. */
export const FILE_DATE_ORIGINS: ReadonlySet<ImportOrigin> = new Set([
  "files",
  "clipboard",
  "watched-folder",
]);
