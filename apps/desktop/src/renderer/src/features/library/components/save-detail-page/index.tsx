import { isElement } from "@pond/ui/dom";
import { useHotkeys } from "@tanstack/react-hotkeys";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { AppShell } from "@/features/library/components/workspace-shell";
import type { PreviewStepBinding, ViewerNav } from "@/features/saves";
import {
  activeVideoShown,
  controlKeepsKey,
  isNoteSave,
  loadOpenWithApps,
  openWithKind,
  peekOpenWithApps,
  previewStepRuns,
  saveOwnsKeyboard,
  useTrackVisit,
} from "@/features/saves";
import type { OpenWithApp } from "@/features/saves";
import {
  closeSave,
  followDeparture,
  primarySelection,
  resultNavigation,
  selection,
  stepSave,
} from "@/features/saves/navigation";
import { useSave } from "@/features/saves/pool";
import type { Save } from "@/features/saves/types";
import {
  buildViewerMenu,
  fileIndexFromSlide,
  hasArchive,
  SaveArchiveViewer,
  SaveViewer,
  setSaveViewerFileIndex,
  setSaveViewerNavigation,
  TextViewer,
  viewerEscape,
} from "@/features/saves/viewers";
import type { ViewerNavigation } from "@/features/saves/viewers";
import { tagClipboard } from "@/features/tags";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { bindingKeys, useShortcutBindings } from "@/shared/lib/shortcuts";
import type { ShortcutDef } from "@/shared/lib/shortcuts";
import styles from "./styles.module.css";

type DetailAction =
  | { kind: "step"; delta: -1 | 1; withinSave: boolean }
  | { kind: "close" };

interface DetailHotkey {
  hotkey: NonNullable<ShortcutDef["keys"]>;
  when?: (event: KeyboardEvent) => boolean;
  action: DetailAction;
}

/** Whether focus is on the Library grid's cards, which keep their own keys beside the viewer. */
function gridHasFocus(): boolean {
  return (
    isElement(document.activeElement) &&
    document.activeElement.closest("[data-save-collection]") !== null
  );
}

export function SaveDetailPage({
  id,
  split = false,
}: {
  id: string;
  /** Shown beside the Library grid, which keeps focus and its keys until the viewer is clicked or entered. */
  split?: boolean;
}) {
  const save = useSave(id);
  const shortcuts = useShortcutBindings();
  useTrackVisit(id);

  useEffect(() => {
    if (primarySelection.get() !== id) primarySelection.set(id);
    selection.setCursor(id);
  }, [id]);

  useEffect(() => followDeparture(id), [id]);

  const step = useCallback((delta: number) => stepSave(id, delta), [id]);

  const viewerNav = useRef<ViewerNav | null>(null);

  const stepImageOrSave = useCallback(
    (delta: number) => {
      if (viewerNav.current?.step(delta)) return;
      step(delta);
    },
    [step],
  );

  const stepRuns = (binding: PreviewStepBinding) => (event: KeyboardEvent) =>
    previewStepRuns({
      event,
      binding,
      bindings: shortcuts,
      videoShown: activeVideoShown(),
    });

  const hotkeys: Array<DetailHotkey> = [
    {
      hotkey: bindingKeys(shortcuts, "viewer.step-prev"),
      when: stepRuns("step"),
      action: { kind: "step", delta: -1, withinSave: true },
    },
    {
      hotkey: bindingKeys(shortcuts, "viewer.step-next"),
      when: stepRuns("step"),
      action: { kind: "step", delta: 1, withinSave: true },
    },
    {
      hotkey: bindingKeys(shortcuts, "viewer.video-step-prev"),
      when: stepRuns("video-step"),
      action: { kind: "step", delta: -1, withinSave: true },
    },
    {
      hotkey: bindingKeys(shortcuts, "viewer.video-step-next"),
      when: stepRuns("video-step"),
      action: { kind: "step", delta: 1, withinSave: true },
    },
    {
      hotkey: bindingKeys(shortcuts, "viewer.prev-save"),
      action: { kind: "step", delta: -1, withinSave: false },
    },
    {
      hotkey: bindingKeys(shortcuts, "viewer.next-save"),
      action: { kind: "step", delta: 1, withinSave: false },
    },
    {
      hotkey: "Escape",
      action: { kind: "close" },
    },
  ];
  const run = (action: DetailAction) => {
    if (action.kind === "close") {
      if (viewerEscape.cancel()) return;
      /** Beside the grid, Esc hands focus back to it; Esc there closes the viewer. */
      if (split) void resultNavigation.reveal(id, { focus: true });
      else closeSave();
    } else if (action.withinSave) {
      stepImageOrSave(action.delta);
    } else {
      step(action.delta);
    }
  };

  useHotkeys(
    hotkeys.map(({ hotkey, when, action }) => ({
      hotkey,
      callback: (event: KeyboardEvent) => {
        if (!saveOwnsKeyboard(event)) return;
        if (split && gridHasFocus()) return;
        if (event.key !== "Escape" && controlKeepsKey(event)) return;
        if (when && !when(event)) return;
        event.preventDefault();
        run(action);
      },
      options: {
        ignoreInputs: true,
        preventDefault: false,
        conflictBehavior: "allow" as const,
      },
    })),
  );

  return <SaveDetailSession save={save} viewerNav={viewerNav} split={split} />;
}

function SaveDetailSession({
  save,
  viewerNav,
  split,
}: {
  save: Save | undefined;
  viewerNav: RefObject<ViewerNav | null>;
  split: boolean;
}) {
  const saveId = save?.id;
  const pageRef = useRef<HTMLElement>(null);
  /**
   * Runs after the viewer's own effects, so it leaves a field that took focus, like a new Note's title, alone.
   * Beside the grid, focus stays on the cards being browsed.
   */
  useEffect(() => {
    const page = pageRef.current;
    if (!saveId || !page || page.contains(document.activeElement)) return;
    if (split && gridHasFocus()) return;
    page.focus({ preventScroll: true });
  }, [saveId, split]);
  const [activeFile, setActiveFile] = useState<{
    saveId?: string;
    fileIndex: number | null;
  }>({ fileIndex: null });
  const activeFileIndex =
    activeFile.saveId === saveId ? activeFile.fileIndex : null;
  const onActiveFileIndexChange = useCallback(
    (fileIndex: number | null) => {
      setActiveFile({ saveId, fileIndex });
      setSaveViewerFileIndex(fileIndex);
    },
    [saveId],
  );

  const onNavigationChange = useCallback(
    (navigation: ViewerNavigation | undefined) => {
      setSaveViewerNavigation(
        navigation && saveId ? { ...navigation, saveId } : null,
      );
    },
    [saveId],
  );

  useEffect(() => {
    if (!saveId) return;
    return () => {
      setSaveViewerFileIndex(null);
      setSaveViewerNavigation(null);
    };
  }, [saveId]);

  const menuVideo = useRef<HTMLVideoElement | null>(null);
  const menuFileIndex = useRef<number | null>(null);
  const [openWith, setOpenWith] = useState<{
    saveId?: string;
    apps: Array<OpenWithApp>;
  }>({ apps: [] });
  const openWithApps = openWith.saveId === saveId ? openWith.apps : [];

  if (!save) {
    return (
      <AppShell.Content>
        <div className={styles.page} />
      </AppShell.Content>
    );
  }

  return (
    <AppShell.Content>
      <SpecContextMenu
        search
        searchLabel="Search save operations"
        buildItems={() => {
          const fileIndex = menuFileIndex.current ?? activeFileIndex;
          const peeked = peekOpenWithApps(openWithKind(save, fileIndex));
          return buildViewerMenu(save, {
            clipboardEmpty: tagClipboard.get().length === 0,
            video: menuVideo.current,
            fileIndex,
            openWithApps: peeked.length ? peeked : openWithApps,
          });
        }}
        onOpen={(eventDetails) => {
          const target = eventDetails.event?.target;
          const slide = isElement(target)
            ? target.closest("[data-blossom-slide]")
            : null;
          menuVideo.current =
            slide?.querySelector<HTMLVideoElement>("video") ?? null;
          menuFileIndex.current = fileIndexFromSlide(slide) ?? activeFileIndex;
          void loadOpenWithApps({
            ids: [save.id],
            fileIndex: menuFileIndex.current,
            kind: openWithKind(save, menuFileIndex.current),
            onApps: (apps) => setOpenWith({ saveId: save.id, apps }),
          });
        }}
      >
        <section
          ref={pageRef}
          className={styles.page}
          data-save-details=""
          tabIndex={-1}
          aria-label={save.title || "Save viewer"}
        >
          <div className={styles.main}>
            {hasArchive(save) ? (
              <SaveArchiveViewer key={save.id} save={save} />
            ) : isNoteSave(save) ? (
              <TextViewer key={save.id} save={save} />
            ) : (
              <SaveViewer
                save={save}
                onActiveFileIndexChange={onActiveFileIndexChange}
                onNavigationChange={onNavigationChange}
                navRef={viewerNav}
              />
            )}
          </div>
        </section>
      </SpecContextMenu>
    </AppShell.Content>
  );
}
