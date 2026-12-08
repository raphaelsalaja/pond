import type { OpenWithApp } from "@/features/saves/lib/open-with-menu";
import type { Save, SaveFile } from "@/features/saves/types";

export interface BuildSaveMenuOptions {
  clipboardEmpty: boolean;
  fileIndex?: number | null;
  openWithApps?: ReadonlyArray<OpenWithApp>;
  opened?: boolean;
  folderId?: string | null;
  pinnedIds?: ReadonlyArray<string>;
  coverSaveId?: string | null;
  fontActivated?: boolean;
}

export interface SaveMenuContext {
  saves: ReadonlyArray<Save>;
  save: Save;
  ids: Array<string>;
  batch: boolean;
  incomplete: boolean;
  clipboardEmpty: boolean;
  fileIndex: number | null;
  openWithApps: ReadonlyArray<OpenWithApp>;
  opened: boolean;
  resolvedFolderId: string | null;
  resolvedPinned: ReadonlyArray<string>;
  resolvedCover: string | null;
  inFolder: boolean;
  isPinned: boolean;
  isCover: boolean;
  hasFiles: boolean;
  /** Some target has a still image `sharp` can turn into WebP. */
  hasWebpConvertibleImage: boolean;
  /** Some target has an original image file to search with. */
  hasImageFile: boolean;
  /** Every target is a text Save, Notes included: image actions have nothing to work on. */
  textOnly: boolean;
  /** Every target is a Note, whose `note.md` must stay Markdown. */
  allNotes: boolean;
  hasTags: boolean;
  allTrashed: boolean;
  hasUrl: boolean;
  /** Some Save came from a web address, so Copy URL has something to copy. */
  hasSourceUrl: boolean;
  hasHttpUrl: boolean;
  targetFile: SaveFile | null;
  isGif: boolean;
  isWebp: boolean;
  isVideo: boolean;
  canDownloadVideo: boolean;
  canRemoveVideo: boolean;
  copyLabel: string;
  archivable: boolean;
  canResetThumbnail: boolean;
  canViewThumbnail: boolean;
  canRename: boolean;
  canGroup: boolean;
  canSplit: boolean;
  fontActivated: boolean;
}
