import { IconMinus, IconPlus } from "@pond/icons";
import { Button, cssVars, Dialog } from "@pond/ui";
import { isHTMLElement } from "@pond/ui/dom";
import { useHotkey } from "@tanstack/react-hotkeys";
import log from "electron-log/renderer";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { CSSProperties, ReactNode } from "react";
import {
  activeVideoShown,
  CardThumb,
  collectionOwnsKeyboard,
  controlKeepsKey,
  displayTitleForSave,
  inspect,
  isNoteSave,
  KebabMenu,
  MediaViewer,
  onQuickPreviewRequest,
  openSave,
  previewFileIndex,
  previewStepRuns,
  restoreGroup,
  runViewerAction,
  selectFromGroup,
  StoredFileViewer,
  selectOnlySave,
  storedFileViewerKind,
  useInspect,
} from "@/features/saves";
import type {
  PreviewStepBinding,
  ViewerNav,
  ViewerPosition,
} from "@/features/saves";
import { pickPrimaryFile } from "@/features/saves/media";
import {
  openSaveId,
  resultNavigation,
  selection,
  useSelectedIds,
  useSelectionCursor,
  useSelectionGroup,
  useSelectionSize,
} from "@/features/saves/navigation";
import { ensureSaves, useSave } from "@/features/saves/pool";
import type { SaveFile } from "@/features/saves/types";
import { isEditableTarget } from "@/shared/lib/editable-target";
import { bindingKeys, useShortcutBindings } from "@/shared/lib/shortcuts";
import { usePrefs } from "@/shared/state/prefs";
import { Compare } from "./compare";
import { PreviewGrid } from "./grid";
import { usePreviewGrid } from "./grid/use-preview-grid";
import type { PreviewGridModel } from "./grid/use-preview-grid";
import { PreviewBar } from "./title-bar";

/** Notes render with the editor's typography, which only loads when a Note is previewed. */
const NotePreview = lazy(() =>
  import("@/features/saves/viewers").then((module) => ({
    default: module.NotePreview,
  })),
);
import styles from "./styles.module.css";

const NO_IDS: ReadonlyArray<string> = [];

/** Lays the grid out beside the popup it sizes, and only while the preview is mounted. */
function WithPreviewGrid({
  ids,
  children,
}: {
  ids: ReadonlyArray<string>;
  children: (grid: PreviewGridModel) => ReactNode;
}) {
  return children(usePreviewGrid(ids));
}

export function HoverPreview() {
  const [open, setOpen] = useState(false);
  const [peek, setPeek] = useState(false);
  const [hoverId, setHoverId] = useState<string | null>(null);
  const [compareZoom, setCompareZoom] = useState(1);
  const [position, setPosition] = useState<{
    saveId: string;
    position: ViewerPosition | null;
  } | null>(null);
  const heldKey = useRef<string | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<HTMLDivElement>(null);
  const viewerNav = useRef<ViewerNav | null>(null);
  const navigation = useRef(Promise.resolve());
  const [prefs] = usePrefs("viewer");
  const shortcuts = useShortcutBindings();
  const { grayscale, compare } = useInspect();
  const selectedCount = useSelectionSize();
  const selectedIds = useSelectedIds();
  const selectedId = useSelectionCursor();
  const group = useSelectionGroup();
  const several = selectedCount >= 2;
  const gridded = several && !compare;
  const compareIds = compare ? [...selection.snapshot()].slice(0, 2) : [];
  const [lastCount, setLastCount] = useState(selectedCount);
  const [emptied, setEmptied] = useState(false);
  /** Trashing the whole grid keeps the cursor for the full viewer, but that Save must not take the grid's place. */
  if (lastCount !== selectedCount) {
    setLastCount(selectedCount);
    const gone = lastCount >= 2 && selectedCount === 0;
    setEmptied(gone);
    if (gone) setOpen(false);
  }
  const save = useSave(emptied ? null : selectedId);
  const peekSave = useSave(open || compare ? null : hoverId);
  const compareA = useSave(compareIds[0] ?? null);
  const compareB = useSave(compareIds[1] ?? null);
  if (!compare && compareZoom !== 1) {
    setCompareZoom(1);
  }
  /** Trashing what's shown leaves nothing to preview; staying open would show the next Save clicked. */
  if (open && !several && !selectedId) {
    setOpen(false);
  }

  useHotkey(
    bindingKeys(shortcuts, "grid.preview"),
    (event) => {
      if (event.isComposing || event.repeat || isEditableTarget(event.target)) {
        return;
      }
      if (open) {
        event.preventDefault();
        heldKey.current = null;
        setOpen(false);
        return;
      }
      if (event.defaultPrevented || !collectionOwnsKeyboard()) return;
      if (openSaveId()) return;
      const several = selection.size() >= 2;
      const selected = selection.getCursor() ?? selection.snapshot()[0];
      if (!selected) return;
      if (
        isHTMLElement(event.target) &&
        event.target.closest("button") &&
        !event.target.closest("[data-save-id]")
      ) {
        return;
      }
      event.preventDefault();
      heldKey.current = event.code;
      /** macOS Quick Look takes one file, so several Saves open in Pond's own grid. */
      const previews =
        prefs.spaceAction === "preview" ||
        (several && prefs.spaceAction === "quick-look");
      if (!previews) {
        runViewerAction(selected, prefs.spaceAction);
        return;
      }
      setPeek(false);
      setEmptied(false);
      setOpen(true);
    },
    { preventDefault: false, ignoreInputs: true },
  );

  const showSave = useCallback(async (id: string) => {
    await ensureSaves([id]);
    selectOnlySave(id);
  }, []);
  useEffect(
    () =>
      onQuickPreviewRequest((saveId, options) => {
        void showSave(saveId).then(() => {
          setPeek(options.peek === true);
          setOpen(true);
        });
      }),
    [showSave],
  );
  useEffect(
    () =>
      window.pond.onPreviewNeighborRequested((request) => {
        void (async () => {
          if (request.windowId === null) return;
          let current = request.saveId;
          for (let checked = 0; checked < 50; checked++) {
            const saveId = await resultNavigation.next(current, request.delta);
            if (!saveId) return;
            await ensureSaves([saveId]);
            const fileIndex = previewFileIndex(saveId, request.kind);
            if (fileIndex !== null) {
              await window.pond.navigatePreviewWindow({
                windowId: request.windowId,
                saveId,
                fileIndex,
              });
              return;
            }
            current = saveId;
          }
        })().catch((cause: unknown) => {
          log.warn("[pond preview] neighbor navigation failed", cause);
        });
      }),
    [],
  );

  const step = (delta: number, withinSave: boolean) => {
    if (withinSave && viewerNav.current?.step(delta)) return;
    navigation.current = navigation.current
      .then(async () => {
        const id = selection.getCursor();
        if (!id) return;
        const next = await resultNavigation.next(id, delta);
        if (next) await showSave(next);
      })
      .catch((cause: unknown) => {
        log.warn("[pond preview] step failed", cause);
      });
  };
  const stepHotkey =
    (binding: PreviewStepBinding, delta: number) => (event: KeyboardEvent) => {
      if (
        !previewStepRuns({
          event,
          binding,
          bindings: shortcuts,
          videoShown: activeVideoShown(),
        })
      ) {
        return;
      }
      event.preventDefault();
      step(delta, true);
    };
  const stepOptions = {
    enabled: open && !several,
    ignoreInputs: true,
    preventDefault: false,
    conflictBehavior: "allow" as const,
  };
  useHotkey(
    bindingKeys(shortcuts, "viewer.step-prev"),
    stepHotkey("step", -1),
    stepOptions,
  );
  useHotkey(
    bindingKeys(shortcuts, "viewer.step-next"),
    stepHotkey("step", 1),
    stepOptions,
  );
  useHotkey(
    bindingKeys(shortcuts, "viewer.video-step-prev"),
    stepHotkey("video-step", -1),
    stepOptions,
  );
  useHotkey(
    bindingKeys(shortcuts, "viewer.video-step-next"),
    stepHotkey("video-step", 1),
    stepOptions,
  );
  useHotkey(bindingKeys(shortcuts, "viewer.prev-save"), () => step(-1, false), {
    enabled: open && !several,
    ignoreInputs: true,
  });
  useHotkey(bindingKeys(shortcuts, "viewer.next-save"), () => step(1, false), {
    enabled: open && !several,
    ignoreInputs: true,
  });

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (
        isEditableTarget(event.target) ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      if (
        event.key.toLowerCase() === "z" &&
        !open &&
        collectionOwnsKeyboard()
      ) {
        setHoverId(selection.getCursor());
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "z") setHoverId(null);
      if (
        event.code === heldKey.current &&
        prefs.spaceAction === "preview" &&
        prefs.spaceBehavior === "hold"
      ) {
        setOpen(false);
      }
    };
    const blur = () => {
      setHoverId(null);
      if (prefs.spaceAction === "preview" && prefs.spaceBehavior === "hold") {
        setOpen(false);
      }
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", blur);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", blur);
    };
  }, [open, prefs.spaceAction, prefs.spaceBehavior]);

  const saveId = save?.id ?? null;
  const onPositionChange = useCallback(
    (next: ViewerPosition | null) => {
      if (saveId) setPosition({ saveId, position: next });
    },
    [saveId],
  );
  const attachPopup = useCallback(
    (node: HTMLDivElement | null) => {
      popupRef.current = node;
      if (node && !compare) zoomToCard(node, selection.getCursor());
    },
    [compare],
  );
  useLayoutEffect(() => {
    const node = popupRef.current;
    if (!open && node && !compare) zoomToCard(node, selection.getCursor());
  }, [open, compare]);

  const close = () => {
    setOpen(false);
    setPeek(false);
    inspect.setCompare(false);
  };

  if (peekSave) {
    const peekFile = pickPrimaryFile(peekSave);
    const fit =
      peekFile && storedFileViewerKind(peekFile)
        ? undefined
        : mediaFit(peekFile, peekSave);
    return (
      <div className={styles.root}>
        <div
          className={styles.frame}
          style={fit}
          data-fit={fit ? "" : undefined}
          data-grayscale={grayscale || undefined}
        >
          <CardThumb save={peekSave} />
        </div>
      </div>
    );
  }

  const file = save ? pickPrimaryFile(save) : null;
  const storedFile = file && storedFileViewerKind(file) ? file : null;
  const fit =
    save && !compare && !several && !storedFile
      ? mediaFit(file, save)
      : undefined;
  const current = position?.saveId === saveId ? position.position : null;
  const fileIndex =
    current?.fileIndex ?? (save && file ? save.files.indexOf(file) : -1);
  const comparing = compare && compareA && compareB;
  const title = comparing
    ? "Compare Saves"
    : gridded
      ? `${selectedCount} Saves`
      : save
        ? displayTitleForSave(save)
        : "Preview";

  return (
    <Dialog.Root
      open={(open || compare) && !!(save || comparing || gridded)}
      modal={false}
      disablePointerDismissal={!peek || compare}
      onOpenChange={(next) => {
        if (!next) close();
      }}
      onOpenChangeComplete={(next) => {
        /** Once it's out of sight, so the grid never flashes while one of its Saves closes. */
        if (!next) restoreGroup();
      }}
    >
      <Dialog.Portal>
        {peek && !compare ? <Dialog.Backdrop data-peek-backdrop /> : null}
        <WithPreviewGrid ids={gridded ? selectedIds : NO_IDS}>
          {(grid) => (
            <Dialog.Popup
              ref={attachPopup}
              initialFocus={() => gridRef.current ?? popupRef.current}
              tabIndex={-1}
              aria-label={title}
              className={styles.popup}
              style={
                grid.items.length > 0
                  ? cssVars({
                      "--grid-width": `${grid.popup.width}px`,
                      "--grid-height": `${grid.popup.height}px`,
                    })
                  : fit
              }
              data-grid={grid.items.length > 0 ? "" : undefined}
              data-fit={fit ? "" : undefined}
              data-sized={fit || grid.items.length > 0 ? "" : undefined}
              data-quick-preview
              onKeyDown={(event) => {
                /** Base UI stops arrow keys at the popup, so they'd never reach the step hotkeys. */
                if (!controlKeepsKey(event.nativeEvent)) {
                  event.preventBaseUIHandler();
                }
              }}
            >
              <PreviewBar.Floating
                position={comparing || gridded ? null : current}
                onClose={close}
                onStep={(delta) => viewerNav.current?.step(delta)}
                onFullScreen={
                  comparing || gridded
                    ? undefined
                    : () => {
                        void viewerRef.current
                          ?.querySelector<HTMLElement>("[data-viewer-root]")
                          ?.requestFullscreen()
                          .catch((cause: unknown) => {
                            log.warn(
                              "[pond preview] full screen failed",
                              cause,
                            );
                          });
                      }
                }
                onExpand={
                  comparing || gridded || !save
                    ? undefined
                    : () => {
                        /** The open Save's commands reach only it, so the rest of the group isn't selected again. */
                        selection.setGroup([]);
                        close();
                        openSave(save.id);
                      }
                }
              >
                {comparing ? (
                  <>
                    <PreviewBar.Tool
                      label="Zoom Out"
                      onClick={() =>
                        setCompareZoom((zoom) => Math.max(0.5, zoom / 1.25))
                      }
                    >
                      <IconMinus />
                    </PreviewBar.Tool>
                    <span className={styles.zoom}>
                      {Math.round(compareZoom * 100)}%
                    </span>
                    <PreviewBar.Tool
                      label="Zoom In"
                      onClick={() =>
                        setCompareZoom((zoom) => Math.min(4, zoom * 1.25))
                      }
                    >
                      <IconPlus />
                    </PreviewBar.Tool>
                  </>
                ) : null}
                {!several && group.length > 1 ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => restoreGroup()}
                  >
                    Show Grid
                  </Button>
                ) : null}
                {several ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => inspect.toggleCompare()}
                  >
                    {compare ? "Close Comparison" : "Compare"}
                  </Button>
                ) : null}
                {save && !comparing && !gridded && fileIndex >= 0 ? (
                  <KebabMenu save={save} fileIndex={fileIndex} />
                ) : null}
              </PreviewBar.Floating>
              <div ref={viewerRef} className={styles.viewer}>
                {comparing ? (
                  <Compare
                    saves={[compareA, compareB]}
                    zoom={compareZoom}
                    grayscale={grayscale}
                    onZoom={setCompareZoom}
                  />
                ) : gridded ? (
                  <PreviewGrid
                    grid={grid}
                    listRef={gridRef}
                    grayscale={grayscale}
                    onOpen={(id) => {
                      selectFromGroup(id, grid.order);
                      popupRef.current?.focus({ preventScroll: true });
                    }}
                  />
                ) : save ? (
                  isNoteSave(save) ? (
                    <Suspense fallback={null}>
                      <NotePreview key={save.id} save={save} />
                    </Suspense>
                  ) : storedFile ? (
                    <StoredFileViewer
                      save={save}
                      file={storedFile}
                      showControls={false}
                    />
                  ) : (
                    <MediaViewer
                      key={save.id}
                      save={save}
                      onNavigate={(id) => {
                        void showSave(id).catch((cause: unknown) => {
                          log.warn("[pond preview] navigation failed", cause);
                        });
                      }}
                      onPositionChange={onPositionChange}
                      navRef={viewerNav}
                      showControls={false}
                    />
                  )
                ) : null}
              </div>
            </Dialog.Popup>
          )}
        </WithPreviewGrid>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function mediaFit(
  ...sources: ReadonlyArray<Pick<SaveFile, "width" | "height"> | null>
): CSSProperties | undefined {
  const size = sources.find((source) => source?.width && source.height);
  if (!size?.width || !size.height) return undefined;
  return cssVars({
    "--ratio": size.width / size.height,
    "--natural-width": `${size.width}px`,
  });
}

/** Sets the popup's enter and exit transform so it grows out of, and shrinks back into, the save's card. */
function zoomToCard(popup: HTMLElement, saveId: string | null): void {
  /** Measuring resolves the dialog's own starting scale first, so hold transitions until the card-sized start replaces it. */
  const opening = popup.hasAttribute("data-starting-style");
  if (opening) popup.style.transition = "none";
  const thumb = saveId
    ? document.querySelector(
        `[data-library-card][data-save-id="${CSS.escape(saveId)}"] [data-card-thumb]`,
      )
    : null;
  const rect = thumb?.getBoundingClientRect();
  const visible =
    rect &&
    rect.width > 0 &&
    rect.bottom > 0 &&
    rect.right > 0 &&
    rect.top < window.innerHeight &&
    rect.left < window.innerWidth;
  if (!visible || !popup.offsetWidth || !popup.offsetHeight) {
    delete popup.dataset.zoom;
    popup.style.transition = "";
    return;
  }
  popup.dataset.zoom = "";
  popup.style.setProperty(
    "--zoom-x",
    `${rect.left + rect.width / 2 - popup.offsetLeft}px`,
  );
  popup.style.setProperty(
    "--zoom-y",
    `${rect.top + rect.height / 2 - popup.offsetTop}px`,
  );
  popup.style.setProperty(
    "--zoom-scale",
    String(
      Math.max(
        rect.width / popup.offsetWidth,
        rect.height / popup.offsetHeight,
      ),
    ),
  );
  if (opening) {
    popup.getBoundingClientRect();
    popup.style.transition = "";
  }
}
