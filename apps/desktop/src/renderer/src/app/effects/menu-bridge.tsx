import { isSource } from "@pond/schema/sources";
import { Dialog } from "@pond/ui";
import { isBlankDocumentKind } from "@shared/blank-documents";
import { DEFAULT_FISH_ID } from "@shared/fish-contracts";
import { useEffect } from "react";
import { downloadDialog } from "@/features/downloads";
import { fishPath } from "@/features/fish";
import { selectLibraryNav } from "@/features/library/components/folder-sidebar/navigation";
import {
  createBlankDocument,
  createNote,
  findDuplicates,
  importBookmarks,
  importClipboard,
  importDataExport,
  importEagle,
  importFilePaths,
  importMymind,
  importZotero,
  importPageAssets,
  importPaths,
  importPondPackage,
  newFolder,
  newSmartFolder,
  newSource,
  newTag,
  rescanLibrary,
  runNewAction,
  verifyIntegrity,
} from "@/features/library/components/new-menu/actions";
import { gridTakes } from "@/features/library/lib/grid-commands";
import {
  backupLibrary,
  createLibrary,
  mergeLibrary,
  moveLibrary,
  openLibrary,
  restoreLibrary,
} from "@/features/library/lib/library-location";
import { isLayoutValue } from "@/features/library/lib/view-prefs";
import { ZOOM_DEFAULT } from "@/features/library/lib/zoom";
import { commandMenu } from "@/features/library/state/command-menu";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { newMenuDialog } from "@/features/library/state/new-menu-dialog";
import {
  adjustZoom,
  cycleLayout,
  resetFilters,
  setLayout,
  setZoom,
} from "@/features/library/state/view-store";
import {
  copyId,
  copyPrimaryMedia,
  copyUrl,
  focusPaneTitle,
  openDefaultApp,
  openTagPicker,
  purgeForever,
  refreshSaveMetadata,
  untrashSave,
} from "@/features/saves/lib/actions";
import { confirmEmptyTrash } from "@/features/saves/lib/empty-trash";
import { openSave } from "@/features/saves/lib/save-nav";
import {
  requirePrimarySaveTarget,
  requireSaveTargets,
  saveTargets,
} from "@/features/saves/lib/save-targets";
import {
  moveSavesToTrash,
  moveSelectionToTrash,
} from "@/features/saves/lib/triage";
import { sourceUrl } from "@/features/saves/lib/url-list";
import { inspect } from "@/features/saves/state/inspect";
import { pool } from "@/features/saves/state/pool";
import { saveSplit } from "@/features/saves/state/save-split";
import { CONNECTABLE, WATCH_MENU_SOURCES } from "@/features/sources/lib/create";
import { openSources } from "@/features/sources/lib/open";
import { pickWatchedFolder } from "@/features/sources/lib/watched-folder";
import { getAppHistory } from "@/shared/lib/app-router";
import { openSettings } from "@/shared/lib/open-settings";
import { notify } from "@/shared/lib/toast";
import { usePrefs } from "@/shared/state/prefs";
import {
  handleNativeMenuAction,
  shouldIgnoreMenuAction,
} from "./native-menu-actions";

export function MenuBridge() {
  const [, patchPreferences] = usePrefs("preferences");
  const [, patchSaveRecents] = usePrefs("saveRecents");

  useEffect(
    () =>
      window.pond.onOpenFiles((payload) => {
        if (payload.open) {
          openSave(payload.open.id);
          if (payload.open.existingDuplicate) {
            notify({
              id: "open-markdown-duplicate",
              title: "Opened Existing Save",
              description: "This Markdown file is already in your Library.",
              timeout: 5000,
            });
          }
        }
        if (payload.importPaths.length > 0) {
          void runNewAction(() => importFilePaths(payload.importPaths));
          return;
        }
        if (!payload.open && payload.failedMarkdown) {
          notify({
            id: "open-markdown-error",
            title: "Couldn't Open Markdown",
            description: "Choose readable, non-empty Markdown files.",
            timeout: 5000,
          });
        }
      }),
    [],
  );

  useEffect(() => {
    return window.pond.onMenuAction(({ id, source }) => {
      if (shouldIgnoreMenuAction(source, id)) return;
      if (handleNativeMenuAction(id)) return;
      if (id.startsWith("library.new-blank-")) {
        const kind = id.slice("library.new-blank-".length);
        if (isBlankDocumentKind(kind)) {
          void runNewAction(() => createBlankDocument(kind));
        }
        return;
      }
      if (id.startsWith("library.connect-")) {
        const source = id.slice("library.connect-".length);
        if (isSource(source) && CONNECTABLE.includes(source)) {
          newSource("connect", source);
        }
        return;
      }
      if (id.startsWith("library.watch-")) {
        const source = id.slice("library.watch-".length);
        if (isSource(source) && WATCH_MENU_SOURCES.includes(source)) {
          newSource("watch", source);
        }
        return;
      }
      switch (id) {
        case "history.back":
          getAppHistory()?.back();
          return;

        case "history.forward":
          getAppHistory()?.forward();
          return;

        case "history.clear":
          void patchSaveRecents({ entries: [] });
          return;

        case "view.inspector.toggle":
          libraryChrome.toggleDetails();
          return;

        case "view.sidebars.toggle":
          libraryChrome.toggleSidebars();
          return;

        case "view.split.toggle":
          saveSplit.toggle();
          return;

        case "view.split.side":
          saveSplit.setLayout("side");
          return;

        case "view.split.filmstrip":
          saveSplit.setLayout("filmstrip");
          return;

        case "view.layout.cycle":
          if (gridTakes("view")) cycleLayout();
          return;

        case "view.zoom-in":
          if (gridTakes("view")) adjustZoom(20);
          return;

        case "view.zoom-out":
          if (gridTakes("view")) adjustZoom(-20);
          return;

        case "view.zoom-reset":
          if (gridTakes("view")) setZoom(ZOOM_DEFAULT);
          return;

        case "library.search":
          commandMenu.open();
          return;

        case "nav.library":
          resetFilters();
          selectLibraryNav({ kind: "all" });
          return;

        case "nav.inbox":
          selectLibraryNav({ kind: "inbox" });
          return;

        case "nav.uncategorized":
          selectLibraryNav({ kind: "uncategorized" });
          return;

        case "nav.untagged":
          selectLibraryNav({ kind: "untagged" });
          return;

        case "nav.sources":
          selectLibraryNav({ kind: "sources" });
          return;

        case "nav.downloads":
          selectLibraryNav({ kind: "downloads" });
          return;

        case "nav.tags":
          selectLibraryNav({ kind: "tags" });
          return;

        case "nav.agent":
          getAppHistory()?.push(fishPath(DEFAULT_FISH_ID));
          return;

        case "nav.trash":
          selectLibraryNav({ kind: "trash" });
          return;

        case "nav.settings":
          openSettings();
          return;

        case "view.layout.waterfall":
        case "view.layout.grid":
        case "view.layout.justified":
        case "view.layout.list": {
          const next = id.slice("view.layout.".length);
          if (isLayoutValue(next) && gridTakes("view")) setLayout(next);
          return;
        }

        case "library.connect":
        case "library.watch":
          openSources({ type: "new-source" });
          return;

        case "view.sidebar.toggle":
          libraryChrome.toggleSidebar();
          return;

        case "view.grayscale":
          inspect.toggleGrayscale();
          return;

        case "theme.light":
          void patchPreferences({
            appearance: "light",
          });
          return;

        case "theme.dark":
          void patchPreferences({
            appearance: "dark",
          });
          return;

        case "theme.system":
          void patchPreferences({ appearance: "system" });
          return;

        case "refresh.all":
          void window.pond.refreshBackfillStart({});
          return;

        case "refresh.cancel":
          void window.pond.refreshBackfillCancel();
          return;

        case "trash.empty":
          confirmEmptyTrash();
          return;

        case "trash.restore-all":
          void window.pond.query("saves.restoreAll", {});
          return;

        case "library.move":
          Dialog.confirm({
            title: "Move Library",
            description:
              "Pond will verify the new copy before removing the library from its current location.",
            confirmLabel: "Move",
            onConfirm: moveLibrary,
          });
          return;

        case "library.new":
          void createLibrary();
          return;

        case "library.open":
          void openLibrary();
          return;

        case "library.backup":
          void backupLibrary();
          return;

        case "library.restore":
          void restoreLibrary();
          return;

        case "library.merge":
          void mergeLibrary();
          return;

        case "library.new-folder":
          void newFolder();
          return;

        case "library.new-smart-folder":
          newSmartFolder();
          return;

        case "library.new-note":
          void runNewAction(createNote);
          return;

        case "library.new-tag":
          newTag("tag");
          return;

        case "library.new-tag-group":
          newTag("tag-group");
          return;

        case "library.import-files":
          void runNewAction(() => importPaths("files"));
          return;

        case "library.import-folders":
          void runNewAction(() => importPaths("folders"));
          return;

        case "library.import-links":
          newMenuDialog.open({ kind: "links" });
          return;

        case "library.download":
          downloadDialog.open();
          return;

        case "library.import-clipboard":
          void runNewAction(importClipboard);
          return;

        case "library.import-bookmarks":
          void runNewAction(importBookmarks);
          return;

        case "library.import-mymind":
          void runNewAction(importMymind);
          return;

        case "library.import-zotero":
          void runNewAction(importZotero);
          return;

        case "library.import-data-export":
          void runNewAction(importDataExport);
          return;

        case "library.import-page-assets":
          Dialog.prompt({
            title: "Import Page Assets",
            description:
              "Pond saves the images and files from the page you enter.",
            confirmLabel: "Import",
            placeholder: "https://",
            emptyError: "Enter a page link to import.",
            onConfirm: (url) => void runNewAction(() => importPageAssets(url)),
          });
          return;

        case "library.import-eagle":
          void runNewAction(importEagle);
          return;

        case "library.import-package":
          void runNewAction(importPondPackage);
          return;

        case "library.auto-import-folder":
          void runNewAction(pickWatchedFolder);
          return;

        case "library.find-duplicates-all":
          findDuplicates("all");
          return;

        case "library.find-duplicates-list":
          findDuplicates("list");
          return;

        case "library.find-duplicates-selected":
          findDuplicates("selected");
          return;

        case "library.rescan":
          void runNewAction(rescanLibrary);
          return;

        case "library.verify-integrity":
          void runNewAction(verifyIntegrity);
          return;

        case "save.open-with-default": {
          const save = currentSave();
          if (!save) return;
          void openDefaultApp(save);
          return;
        }

        case "save.open-original": {
          const save = currentSave();
          if (!save?.url) return;
          void window.pond.openExternal(save.url);
          return;
        }

        case "save.reveal": {
          const sid = requirePrimarySaveTarget();
          if (!sid) return;
          void window.pond.revealSave(sid);
          return;
        }

        case "save.copy-url": {
          const url = sourceUrl(currentSave()?.url);
          if (!url) return;
          void copyUrl(url);
          return;
        }

        case "save.copy-media": {
          const save = currentSave();
          if (!save) return;
          void copyPrimaryMedia(save);
          return;
        }

        case "save.copy-id": {
          const sid = requirePrimarySaveTarget();
          if (!sid) return;
          void copyId(sid);
          return;
        }

        case "save.rename": {
          const save = currentSave();
          if (save?.source !== "local") return;
          focusPaneTitle();
          return;
        }

        case "save.add-tag": {
          const ids = requireSaveTargets();
          if (ids.length > 0) openTagPicker(ids);
          return;
        }

        case "save.refresh": {
          const ids = saveTargets();
          if (ids.length > 1) {
            void (async () => {
              for (const sid of ids) {
                await window.pond.refreshSave(sid);
              }
            })();
            return;
          }
          const save = currentSave();
          if (!save) return;
          void refreshSaveMetadata(save);
          return;
        }

        case "save.trash": {
          const ids = saveTargets();
          if (ids.length > 1) {
            void moveSelectionToTrash(ids);
            return;
          }
          const save = currentSave();
          if (!save) return;
          void moveSavesToTrash([save.id]);
          return;
        }

        case "save.untrash": {
          const save = currentSave();
          if (!save) return;
          void untrashSave(save);
          return;
        }

        case "save.delete-forever": {
          const save = currentSave();
          if (!save) return;
          void purgeForever(save);
          return;
        }

        default:
          return;
      }
    });
  }, [patchPreferences, patchSaveRecents]);

  return null;
}

/** Off a surface that owns Save selection, this is the open Save or nothing. */
function currentSave() {
  const id = requirePrimarySaveTarget();
  if (!id) return null;
  return pool.get(id) ?? null;
}
