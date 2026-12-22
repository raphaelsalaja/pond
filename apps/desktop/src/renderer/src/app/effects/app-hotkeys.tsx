import { isElement } from "@pond/ui/dom";
import { useHotkeySequences, useHotkeys } from "@tanstack/react-hotkeys";
import { useEffect } from "react";
import { CANVASES_PATH, canvases } from "@/features/canvas";
import { downloadDialog } from "@/features/downloads";
import {
  selectLibraryNav,
  showSidebarPanel,
} from "@/features/library/components/folder-sidebar/navigation";
import {
  createNote,
  importPaths,
  newFolder,
  newTag,
  runNewAction,
} from "@/features/library/components/new-menu/actions";
import { gridTakes } from "@/features/library/lib/grid-commands";
import type { LayoutValue } from "@/features/library/lib/view-prefs";
import { ZOOM_DEFAULT } from "@/features/library/lib/zoom";
import { commandMenu } from "@/features/library/state/command-menu";
import { libraryChrome } from "@/features/library/state/library-chrome";
import { libraryHeader } from "@/features/library/state/library-header";
import { newMenuDialog } from "@/features/library/state/new-menu-dialog";
import {
  adjustZoom,
  cycleLayout,
  cycleSortKey,
  setLayout,
  setZoom,
  toggleSortDir,
} from "@/features/library/state/view-store";
import { confirmEmptyTrash } from "@/features/saves/lib/empty-trash";
import {
  collectionOwnsKeyboard,
  saveOwnsKeyboard,
  windowOwnsKeyboard,
} from "@/features/saves/lib/keyboard-owner";
import { inspect } from "@/features/saves/state/inspect";
import { saveSplit } from "@/features/saves/state/save-split";
import { openSources } from "@/features/sources/lib/open";
import { getAppHistory } from "@/shared/lib/app-router";
import {
  appHotkeyBlockedByEditable,
  isEditableTarget,
} from "@/shared/lib/editable-target";
import { openSettings } from "@/shared/lib/open-settings";
import { currentRouteMeta } from "@/shared/lib/route-meta";
import {
  bindingKeys,
  bindingSequence,
  configureShortcuts,
  useShortcutBindings,
} from "@/shared/lib/shortcuts";
import {
  getPrefsSnapshot,
  patchPrefsSection,
  usePrefs,
} from "@/shared/state/prefs";
import { handleNativeMenuAction } from "./native-menu-actions";

function scrollActiveViewport(position: "top" | "bottom"): void {
  const active = document.activeElement;
  const target =
    isElement(active) &&
    active !== document.body &&
    active !== document.documentElement
      ? active.closest<HTMLElement>("[data-scroll-viewport]")
      : document.querySelector<HTMLElement>("[data-scroll-viewport]");
  if (!target) return;
  const motion = getPrefsSnapshot()?.preferences.reduceMotion ?? "system";
  const reduceMotion =
    motion === "always" ||
    (motion !== "never" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  target.scrollTo({
    top: position === "top" ? 0 : target.scrollHeight,
    behavior: reduceMotion ? "instant" : "smooth",
  });
}

/** Runs a layout, sort, zoom or View Options command only while a grid shows its result. */
function onGrid(run: () => void): () => void {
  return () => {
    if (gridTakes("view")) run();
  };
}

function go(path: string): void {
  getAppHistory()?.push(path);
}

function cycleAppearance(): void {
  const current = getPrefsSnapshot()?.preferences.appearance ?? "system";
  const order = ["system", "light", "dark"] as const;
  const idx = order.indexOf(current);
  const next = order[(idx < 0 ? 0 : idx + 1) % order.length] ?? "system";
  void patchPrefsSection("preferences", { appearance: next });
}

/** A page without the sidebar column has nothing to toggle, so the key keeps its usual meaning there. */
function pageHasSidebar(): boolean {
  const meta = currentRouteMeta();
  return !meta?.sidebarHidden && !meta?.railOnly;
}

export function AppHotkeys() {
  const [preferences, , loaded] = usePrefs("shortcuts");
  useEffect(() => {
    if (loaded) configureShortcuts(preferences);
  }, [preferences, loaded]);
  useEffect(() => {
    return window.pond.onShortcutAction((id) => {
      if (isEditableTarget()) return;
      if (id === "view.layout-cycle" && gridTakes("view")) cycleLayout();
    });
  }, []);
  const shortcuts = useShortcutBindings();
  useHotkeySequences(
    [
      {
        sequence: [...bindingSequence(shortcuts, "nav.library")],
        callback: () => {
          libraryChrome.setSidebarPanel("library");
          go("/");
        },
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.inbox")],
        callback: () => {
          libraryChrome.setSidebarPanel("inbox");
          selectLibraryNav({ kind: "inbox" });
        },
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.fish")],
        callback: () => showSidebarPanel("fish"),
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.canvases")],
        callback: () => {
          showSidebarPanel("canvases");
          if (!canvases.snapshot().length) go(CANVASES_PATH);
        },
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.sources")],
        callback: () => {
          libraryChrome.setSidebarPanel("sources");
          go("/sources");
        },
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.downloads")],
        callback: () => {
          libraryChrome.setSidebarPanel("downloads");
          go("/downloads");
        },
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.trash")],
        callback: () => go("/trash"),
      },
      {
        sequence: [...bindingSequence(shortcuts, "nav.settings")],
        callback: () => openSettings(),
      },
    ].map((binding) => ({
      ...binding,
      callback: () => {
        if (isEditableTarget()) return;
        if (
          document.activeElement !== document.body &&
          !collectionOwnsKeyboard()
        ) {
          return;
        }
        binding.callback();
      },
    })),
    { ignoreInputs: true },
  );

  useHotkeys(
    [
      {
        hotkey: bindingKeys(shortcuts, "library.search"),
        callback: (event: KeyboardEvent) => {
          if (event.defaultPrevented) return;
          event.preventDefault();
          commandMenu.toggle();
        },
        options: { ignoreInputs: false, preventDefault: false },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.find"),
        callback: () => handleNativeMenuAction("find.search"),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "app.settings"),
        callback: () => openSettings(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "nav.back"),
        callback: () => getAppHistory()?.back(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "nav.forward"),
        callback: () => getAppHistory()?.forward(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "nav.scroll-top"),
        callback: (event: KeyboardEvent) => {
          event.preventDefault();
          scrollActiveViewport("top");
        },
        options: { ignoreInputs: true, preventDefault: false },
      },
      {
        hotkey: bindingKeys(shortcuts, "nav.scroll-bottom"),
        callback: (event: KeyboardEvent) => {
          event.preventDefault();
          scrollActiveViewport("bottom");
        },
        options: { ignoreInputs: true, preventDefault: false },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.layout-waterfall"),
        callback: onGrid(() => setLayout("waterfall" satisfies LayoutValue)),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.layout-grid"),
        callback: onGrid(() => setLayout("grid")),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.layout-justified"),
        callback: onGrid(() => setLayout("justified")),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.layout-list"),
        callback: onGrid(() => setLayout("list")),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.layout-cycle"),
        callback: onGrid(cycleLayout),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.inspector"),
        callback: () => libraryChrome.toggleDetails(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.sidebars"),
        callback: () => libraryChrome.toggleSidebars(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.split"),
        callback: () => saveSplit.toggle(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.zoom-in"),
        callback: onGrid(() => adjustZoom(20)),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.zoom-out"),
        callback: onGrid(() => adjustZoom(-20)),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.zoom-reset"),
        callback: onGrid(() => setZoom(ZOOM_DEFAULT)),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.sidebar"),
        callback: () => libraryChrome.toggleSidebar(),
        available: pageHasSidebar,
        owns: windowOwnsKeyboard,
        options: { ignoreInputs: true, conflictBehavior: "allow" as const },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.grayscale"),
        callback: () => inspect.toggleGrayscale(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.options"),
        callback: onGrid(() => libraryHeader.togglePopover()),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.display"),
        callback: onGrid(() => libraryHeader.togglePopover()),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.sort-dir"),
        callback: onGrid(toggleSortDir),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.sort-key"),
        callback: onGrid(cycleSortKey),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "view.theme-cycle"),
        callback: () => cycleAppearance(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "sources.new"),
        callback: () => openSources({ type: "new-source" }),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "sources.sync-all"),
        callback: () => {
          void window.pond.syncRunAll();
        },
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.rescan"),
        callback: () => {
          void window.pond.query("library.rescan", {});
        },
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.new-folder"),
        callback: () => newFolder(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.new-tag"),
        callback: () => newTag("tag"),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.new-tag-group"),
        callback: () => newTag("tag-group"),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.new-note"),
        callback: () => void runNewAction(createNote),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.import-files"),
        callback: () => void runNewAction(() => importPaths("files")),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.import-folders"),
        callback: () => void runNewAction(() => importPaths("folders")),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.import-links"),
        callback: () => newMenuDialog.open({ kind: "links" }),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "library.download"),
        callback: () => downloadDialog.open(),
        options: { ignoreInputs: true },
      },
      {
        hotkey: bindingKeys(shortcuts, "trash.empty"),
        callback: () => confirmEmptyTrash(),
        options: { ignoreInputs: true },
      },
    ].map((binding) => ({
      ...binding,
      callback: (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.isComposing) return;
        if (appHotkeyBlockedByEditable(event)) return;
        if (binding.available?.() === false) return;
        const active = document.activeElement;
        const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
        if (
          plain &&
          active !== document.body &&
          !collectionOwnsKeyboard() &&
          !saveOwnsKeyboard(event) &&
          !binding.owns?.(event)
        ) {
          return;
        }
        binding.callback(event);
        if (
          !("preventDefault" in binding.options) ||
          binding.options.preventDefault !== false
        ) {
          event.preventDefault();
        }
      },
      options: { ...binding.options, preventDefault: false },
    })),
  );

  return null;
}
