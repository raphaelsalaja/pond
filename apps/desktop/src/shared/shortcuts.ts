import { normalizeHotkey, validateHotkey } from "@tanstack/hotkeys";
import type { Hotkey } from "@tanstack/hotkeys";
import { GLOBAL_SHORTCUTS, LAYOUT_CYCLE_SHORTCUT } from "./global-shortcuts";
import { messages } from "./i18n";
import type { shortcuts as english } from "./i18n/en/shortcuts";

const t = messages("shortcuts");

/** An unknown platform (such as jsdom's empty string) keeps the original macOS behavior. */
export function shortcutPlatformFromName(
  platform: string,
): "mac" | "windows" | "linux" {
  const value = platform.toLowerCase();
  if (!value || value.includes("mac") || value === "darwin") return "mac";
  if (value.includes("win")) return "windows";
  return "linux";
}

export const SHORTCUT_PLATFORM = shortcutPlatformFromName(
  globalThis.navigator?.platform ?? "",
);

const REVEAL_LABEL_KEY = {
  mac: "saveRevealFinderLabel",
  windows: "saveRevealFileExplorerLabel",
  linux: "saveRevealFileManagerLabel",
} as const;

export type ShortcutGroup =
  | "Global"
  | "Navigate"
  | "View"
  | "Selection"
  | "Saves"
  | "Preview"
  | "Sources"
  | "Tags"
  | "Library";

export interface ShortcutDef {
  label: string;
  group: ShortcutGroup;
  keys?: Hotkey;
  sequence?: ReadonlyArray<Hotkey>;
}

const GROUP_TITLE_KEY = {
  Global: "groupGlobalTitle",
  Navigate: "groupNavigateTitle",
  View: "groupViewTitle",
  Selection: "groupSelectionTitle",
  Saves: "groupSavesTitle",
  Preview: "groupPreviewTitle",
  Sources: "groupSourcesTitle",
  Tags: "groupTagsTitle",
  Library: "groupLibraryTitle",
} as const satisfies Record<ShortcutGroup, keyof typeof english>;

/** Groups stay English in code; this is the name a person reads. */
export function shortcutGroupTitle(group: ShortcutGroup): string {
  return t(GROUP_TITLE_KEY[group]);
}

type LabelKey = {
  [
    Key in keyof typeof english
  ]: (typeof english)[Key] extends `${string}{${string}` ? never : Key;
}[keyof typeof english];

/** The label is a getter so the main process reads it in the language active when it builds a menu. */
function shortcut<const Def extends Omit<ShortcutDef, "label">>(
  key: LabelKey,
  definition: Def,
): Def & { readonly label: string } {
  return {
    ...definition,
    get label() {
      return t(key);
    },
  };
}

export const SHORTCUTS = {
  ...GLOBAL_SHORTCUTS,
  "nav.library": shortcut("navLibraryLabel", {
    sequence: ["G", "L"],
    group: "Navigate",
  }),
  "nav.inbox": shortcut("navInboxLabel", {
    sequence: ["G", "I"],
    group: "Navigate",
  }),
  "nav.fish": shortcut("navFishLabel", {
    sequence: ["G", "F"],
    group: "Navigate",
  }),
  "nav.canvases": shortcut("navCanvasesLabel", {
    sequence: ["G", "C"],
    group: "Navigate",
  }),
  "nav.sources": shortcut("navSourcesLabel", {
    sequence: ["G", "S"],
    group: "Navigate",
  }),
  "nav.downloads": shortcut("navDownloadsLabel", {
    sequence: ["G", "D"],
    group: "Navigate",
  }),
  "nav.trash": shortcut("navTrashLabel", {
    sequence: ["G", "T"],
    group: "Navigate",
  }),
  "nav.settings": shortcut("navSettingsLabel", {
    sequence: ["G", ","],
    group: "Navigate",
  }),
  "nav.back": shortcut("navBackLabel", { keys: "Mod+[", group: "Navigate" }),
  "nav.forward": shortcut("navForwardLabel", {
    keys: "Mod+]",
    group: "Navigate",
  }),
  "nav.scroll-top": shortcut("navScrollTopLabel", {
    keys: "Mod+ArrowUp",
    group: "Navigate",
  }),
  "nav.scroll-bottom": shortcut("navScrollBottomLabel", {
    keys: "Mod+ArrowDown",
    group: "Navigate",
  }),
  "library.search": shortcut("librarySearchLabel", {
    keys: "Mod+K",
    group: "Navigate",
  }),
  "library.find": shortcut("libraryFindLabel", {
    keys: "Mod+F",
    group: "Navigate",
  }),
  "app.settings": shortcut("appSettingsLabel", {
    keys: "Mod+,",
    group: "Navigate",
  }),

  "app.close-window": shortcut("appCloseWindowLabel", {
    keys: "Mod+W",
    group: "Navigate",
  }),

  "view.zoom-in": shortcut("viewZoomInLabel", { keys: "Mod+=", group: "View" }),
  "view.zoom-out": shortcut("viewZoomOutLabel", {
    keys: "Mod+-",
    group: "View",
  }),
  "view.zoom-reset": shortcut("viewZoomResetLabel", {
    keys: "Mod+0",
    group: "View",
  }),
  "view.layout-cycle": LAYOUT_CYCLE_SHORTCUT,
  "view.layout-waterfall": shortcut("viewLayoutWaterfallLabel", {
    keys: "1",
    group: "View",
  }),
  "view.layout-grid": shortcut("viewLayoutGridLabel", {
    keys: "2",
    group: "View",
  }),
  "view.layout-justified": shortcut("viewLayoutJustifiedLabel", {
    keys: "3",
    group: "View",
  }),
  "view.layout-list": shortcut("viewLayoutListLabel", {
    keys: "4",
    group: "View",
  }),
  "view.inspector": shortcut("viewInspectorLabel", {
    keys: "Mod+I",
    group: "View",
  }),
  "view.split": shortcut("viewSplitLabel", {
    keys: "Mod+Alt+S",
    group: "View",
  }),
  "view.sidebar": shortcut("viewSidebarLabel", { keys: "[", group: "View" }),
  "view.sidebars": shortcut("viewSidebarsLabel", {
    keys: "Mod+Alt+B",
    group: "View",
  }),
  "view.grayscale": shortcut("viewGrayscaleLabel", {
    keys: "Mod+Alt+G",
    group: "View",
  }),
  "view.options": shortcut("viewOptionsLabel", { keys: "V", group: "View" }),
  "view.display": shortcut("viewDisplayLabel", { keys: "D", group: "View" }),
  "view.sort-dir": shortcut("viewSortDirLabel", { keys: "Y", group: "View" }),
  "view.sort-key": shortcut("viewSortKeyLabel", {
    keys: "Shift+Y",
    group: "View",
  }),
  "view.theme-cycle": shortcut("viewThemeCycleLabel", {
    keys: "Mod+Shift+D",
    group: "View",
  }),

  "grid.prev": shortcut("gridPrevLabel", {
    keys: "ArrowLeft",
    group: "Selection",
  }),
  "grid.next": shortcut("gridNextLabel", {
    keys: "ArrowRight",
    group: "Selection",
  }),
  "grid.extend-prev": shortcut("gridExtendPrevLabel", {
    keys: "Shift+ArrowLeft",
    group: "Selection",
  }),
  "grid.extend-next": shortcut("gridExtendNextLabel", {
    keys: "Shift+ArrowRight",
    group: "Selection",
  }),
  "grid.up": shortcut("gridUpLabel", { keys: "ArrowUp", group: "Selection" }),
  "grid.down": shortcut("gridDownLabel", {
    keys: "ArrowDown",
    group: "Selection",
  }),
  "grid.extend-up": shortcut("gridExtendUpLabel", {
    keys: "Shift+ArrowUp",
    group: "Selection",
  }),
  "grid.extend-down": shortcut("gridExtendDownLabel", {
    keys: "Shift+ArrowDown",
    group: "Selection",
  }),
  "grid.open": shortcut("gridOpenLabel", { keys: "Enter", group: "Selection" }),
  "grid.preview": shortcut("gridPreviewLabel", {
    keys: "Space",
    group: "Selection",
  }),
  "grid.select-all": shortcut("gridSelectAllLabel", {
    keys: "Mod+A",
    group: "Selection",
  }),
  "grid.clear": shortcut("gridClearLabel", {
    keys: "Escape",
    group: "Selection",
  }),
  "selection.export": shortcut("selectionExportLabel", {
    keys: "X",
    group: "Selection",
  }),

  "trash.empty": shortcut("trashEmptyLabel", {
    keys: "Mod+Shift+Backspace",
    group: "Saves",
  }),

  "save.open": shortcut("saveOpenLabel", { keys: "O", group: "Saves" }),
  "save.copy-image": shortcut("saveCopyImageLabel", {
    keys: "Mod+C",
    group: "Saves",
  }),
  "save.copy-url": shortcut("saveCopyUrlLabel", {
    keys: "Mod+Shift+C",
    group: "Saves",
  }),
  "save.copy-id": shortcut("saveCopyIdLabel", { keys: "I", group: "Saves" }),
  "save.copy-tags": shortcut("saveCopyTagsLabel", {
    keys: "Mod+Shift+T",
    group: "Saves",
  }),
  "save.paste-tags": shortcut("savePasteTagsLabel", {
    keys: "Mod+Shift+V",
    group: "Saves",
  }),
  "save.export": shortcut("saveExportLabel", { keys: "Mod+E", group: "Saves" }),
  "save.refresh": shortcut("saveRefreshLabel", { keys: "R", group: "Saves" }),
  "save.split": shortcut("saveSplitLabel", { keys: "S", group: "Saves" }),
  "save.add-tag": shortcut("saveAddTagLabel", { keys: "A", group: "Saves" }),
  "save.rate-0": shortcut("saveRate0Label", { keys: "Alt+0", group: "Saves" }),
  "save.rate-1": shortcut("saveRate1Label", { keys: "Alt+1", group: "Saves" }),
  "save.rate-2": shortcut("saveRate2Label", { keys: "Alt+2", group: "Saves" }),
  "save.rate-3": shortcut("saveRate3Label", { keys: "Alt+3", group: "Saves" }),
  "save.rate-4": shortcut("saveRate4Label", { keys: "Alt+4", group: "Saves" }),
  "save.rate-5": shortcut("saveRate5Label", { keys: "Alt+5", group: "Saves" }),
  "save.rate-next-0": shortcut("saveRateNext0Label", {
    keys: "Alt+Shift+0",
    group: "Saves",
  }),
  "save.rate-next-1": shortcut("saveRateNext1Label", {
    keys: "Alt+Shift+1",
    group: "Saves",
  }),
  "save.rate-next-2": shortcut("saveRateNext2Label", {
    keys: "Alt+Shift+2",
    group: "Saves",
  }),
  "save.rate-next-3": shortcut("saveRateNext3Label", {
    keys: "Alt+Shift+3",
    group: "Saves",
  }),
  "save.rate-next-4": shortcut("saveRateNext4Label", {
    keys: "Alt+Shift+4",
    group: "Saves",
  }),
  "save.rate-next-5": shortcut("saveRateNext5Label", {
    keys: "Alt+Shift+5",
    group: "Saves",
  }),
  "save.rename": shortcut("saveRenameLabel", { keys: "N", group: "Saves" }),
  "save.open-url": shortcut("saveOpenUrlLabel", { keys: "U", group: "Saves" }),
  "save.reveal": shortcut(REVEAL_LABEL_KEY[SHORTCUT_PLATFORM], {
    keys: "F",
    group: "Saves",
  }),
  "save.trash": shortcut("saveTrashLabel", {
    keys: "Backspace",
    group: "Saves",
  }),
  "save.restore": shortcut("saveRestoreLabel", {
    keys: "Backspace",
    group: "Saves",
  }),
  "save.mark-processed": shortcut("saveMarkProcessedLabel", {
    keys: "P",
    group: "Saves",
  }),
  "save.snooze": shortcut("saveSnoozeLabel", { keys: "H", group: "Saves" }),
  "save.delete-forever": shortcut("saveDeleteForeverLabel", {
    keys: "Mod+Backspace",
    group: "Saves",
  }),

  "viewer.step-prev": shortcut("viewerStepPrevLabel", {
    keys: "ArrowLeft",
    group: "Preview",
  }),
  "viewer.step-next": shortcut("viewerStepNextLabel", {
    keys: "ArrowRight",
    group: "Preview",
  }),
  "viewer.prev-save": shortcut("viewerPrevSaveLabel", {
    keys: "Mod+ArrowLeft",
    group: "Preview",
  }),
  "viewer.next-save": shortcut("viewerNextSaveLabel", {
    keys: "Mod+ArrowRight",
    group: "Preview",
  }),
  "viewer.copy-frame": shortcut("viewerCopyFrameLabel", {
    keys: "Shift+C",
    group: "Preview",
  }),
  "viewer.save-frame": shortcut("viewerSaveFrameLabel", {
    keys: "Shift+S",
    group: "Preview",
  }),
  "viewer.prev-slide": shortcut("viewerPrevSlideLabel", {
    keys: "[",
    group: "Preview",
  }),
  "viewer.next-slide": shortcut("viewerNextSlideLabel", {
    keys: "]",
    group: "Preview",
  }),
  "viewer.mute": shortcut("viewerMuteLabel", { keys: "M", group: "Preview" }),
  "viewer.zoom-fit": shortcut("viewerZoomFitLabel", {
    keys: "`",
    group: "Preview",
  }),
  "viewer.actual-size": shortcut("viewerActualSizeLabel", {
    keys: "Mod+1",
    group: "Preview",
  }),

  "sources.new": shortcut("sourcesNewLabel", {
    keys: "Mod+N",
    group: "Sources",
  }),
  "sources.sync-all": shortcut("sourcesSyncAllLabel", {
    keys: "Mod+Shift+S",
    group: "Sources",
  }),

  "viewer.play-pause": shortcut("viewerPlayPauseLabel", {
    keys: "Space",
    group: "Preview",
  }),
  "viewer.frame-prev": shortcut("viewerFramePrevLabel", {
    keys: "[",
    group: "Preview",
  }),
  "viewer.frame-next": shortcut("viewerFrameNextLabel", {
    keys: "]",
    group: "Preview",
  }),
  "viewer.frame-prev-ten": shortcut("viewerFramePrevTenLabel", {
    keys: normalizeHotkey("Shift+[", SHORTCUT_PLATFORM),
    group: "Preview",
  }),
  "viewer.frame-next-ten": shortcut("viewerFrameNextTenLabel", {
    keys: normalizeHotkey("Shift+]", SHORTCUT_PLATFORM),
    group: "Preview",
  }),
  "viewer.seek-back": shortcut("viewerSeekBackLabel", {
    keys: "ArrowLeft",
    group: "Preview",
  }),
  "viewer.seek-forward": shortcut("viewerSeekForwardLabel", {
    keys: "ArrowRight",
    group: "Preview",
  }),
  "viewer.video-step-prev": shortcut("viewerVideoStepPrevLabel", {
    keys: "Shift+ArrowLeft",
    group: "Preview",
  }),
  "viewer.video-step-next": shortcut("viewerVideoStepNextLabel", {
    keys: "Shift+ArrowRight",
    group: "Preview",
  }),
  "viewer.speed-up": shortcut("viewerSpeedUpLabel", {
    keys: ".",
    group: "Preview",
  }),
  "viewer.speed-down": shortcut("viewerSpeedDownLabel", {
    keys: ",",
    group: "Preview",
  }),
  "viewer.volume-up": shortcut("viewerVolumeUpLabel", {
    keys: "ArrowUp",
    group: "Preview",
  }),
  "viewer.volume-down": shortcut("viewerVolumeDownLabel", {
    keys: "ArrowDown",
    group: "Preview",
  }),

  "save.assign-folders": shortcut("saveAssignFoldersLabel", {
    keys: "Alt+F",
    group: "Saves",
  }),
  "save.add-to-last-folder": shortcut("saveAddToLastFolderLabel", {
    keys: "Shift+D",
    group: "Saves",
  }),
  "save.add-to-recent-folder": shortcut("saveAddToRecentFolderLabel", {
    keys: "Alt+D",
    group: "Saves",
  }),
  "save.assign-multiple-folders": shortcut("saveAssignMultipleFoldersLabel", {
    keys: "Alt+Shift+F",
    group: "Saves",
  }),
  "save.favorite": shortcut("saveFavoriteLabel", {
    keys: "Shift+F",
    group: "Saves",
  }),
  "save.skip": shortcut("saveSkipLabel", { keys: "J", group: "Saves" }),
  "save.skip-back": shortcut("saveSkipBackLabel", {
    keys: "K",
    group: "Saves",
  }),

  "tags.rename": shortcut("tagsRenameLabel", { keys: "E", group: "Tags" }),

  "library.rescan": shortcut("libraryRescanLabel", {
    keys: "Mod+Shift+R",
    group: "Library",
  }),
  "library.new-folder": shortcut("libraryNewFolderLabel", {
    keys: "Mod+Shift+N",
    group: "Library",
  }),
  "library.new-tag": shortcut("libraryNewTagLabel", {
    keys: "Mod+T",
    group: "Library",
  }),
  "library.new-tag-group": shortcut("libraryNewTagGroupLabel", {
    keys: "Mod+Alt+T",
    group: "Library",
  }),
  "library.new-note": shortcut("libraryNewNoteLabel", {
    keys: "Mod+Alt+N",
    group: "Library",
  }),
  "library.import-files": shortcut("libraryImportFilesLabel", {
    keys: "Mod+O",
    group: "Library",
  }),
  "library.import-folders": shortcut("libraryImportFoldersLabel", {
    keys: "Mod+Shift+O",
    group: "Library",
  }),
  "library.import-links": shortcut("libraryImportLinksLabel", {
    keys: "Mod+Shift+U",
    group: "Library",
  }),
  "library.download": shortcut("libraryDownloadLabel", {
    keys: "Mod+Shift+J",
    group: "Library",
  }),
} as const satisfies Record<string, ShortcutDef>;

export type ShortcutId = keyof typeof SHORTCUTS;
export type ShortcutBindings = { [Id in ShortcutId]: ShortcutDef };

export function isValidShortcut(chord: string): boolean {
  const result = validateHotkey(chord);
  return result.valid && result.warnings.length === 0;
}

/** Sequences are fixed; every other shortcut takes recorded keys, even one that ships unbound. */
export function isRecordable(definition: ShortcutDef): boolean {
  return !definition.sequence;
}

export function isShortcutId(id: string): id is ShortcutId {
  return Object.hasOwn(SHORTCUTS, id);
}

export interface ShortcutPreferences {
  profile: "pond" | "eagle";
  overrides: Record<string, string>;
}

export const RATING_COMMANDS = [
  { rating: 0, id: "save.rate-0", nextId: "save.rate-next-0" },
  { rating: 1, id: "save.rate-1", nextId: "save.rate-next-1" },
  { rating: 2, id: "save.rate-2", nextId: "save.rate-next-2" },
  { rating: 3, id: "save.rate-3", nextId: "save.rate-next-3" },
  { rating: 4, id: "save.rate-4", nextId: "save.rate-next-4" },
  { rating: 5, id: "save.rate-5", nextId: "save.rate-next-5" },
] as const;

export function resolveShortcuts(
  preferences: ShortcutPreferences,
): ShortcutBindings {
  const resolved: ShortcutBindings = { ...SHORTCUTS };
  if (preferences.profile === "eagle") {
    resolved["save.assign-folders"] = {
      ...resolved["save.assign-folders"],
      keys: "F",
    };
    resolved["save.add-tag"] = { ...resolved["save.add-tag"], keys: "T" };
    resolved["save.reveal"] = { ...resolved["save.reveal"], keys: "Mod+R" };
    for (const id of [
      "view.layout-waterfall",
      "view.layout-grid",
      "view.layout-justified",
      "view.layout-list",
    ] as const) {
      resolved[id] = {
        ...resolved[id],
        keys: normalizeHotkey(`Alt+${SHORTCUTS[id].keys}`, SHORTCUT_PLATFORM),
      };
    }
    for (const command of RATING_COMMANDS) {
      resolved[command.id] = {
        ...resolved[command.id],
        keys: normalizeHotkey(String(command.rating), SHORTCUT_PLATFORM),
      };
      resolved[command.nextId] = {
        ...resolved[command.nextId],
        keys: normalizeHotkey(`Shift+${command.rating}`, SHORTCUT_PLATFORM),
      };
    }
  }
  for (const id of Object.keys(resolved).filter(isShortcutId)) {
    const override = preferences.overrides[id];
    if (override && isRecordable(resolved[id]) && isValidShortcut(override)) {
      resolved[id] = {
        ...resolved[id],
        keys: normalizeHotkey(override, SHORTCUT_PLATFORM),
      };
    }
  }
  return resolved;
}
