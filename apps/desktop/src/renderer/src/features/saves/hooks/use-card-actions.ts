import { isHTMLElement } from "@pond/ui/dom";
import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { canImportDrop } from "@/features/saves/lib/import-feedback";
import type { SaveListMode } from "@/features/saves/lib/list";
import {
  notifyUnsupportedDrop,
  pasteImportOf,
  runPasteImport,
} from "@/features/saves/lib/paste-import";
import type { PasteImportTarget } from "@/features/saves/lib/paste-import";
import { isPeekClick } from "@/features/saves/lib/peek-click";
import {
  clearSaveSelection,
  clickSave,
  pickSave,
} from "@/features/saves/lib/select";
import { isLibrarySaveDrag } from "@/features/saves/lib/start-drag";
import { runViewerAction } from "@/features/saves/lib/viewer-actions";
import { requestQuickPreview } from "@/features/saves/state/quick-preview";
import { useSelectionActive } from "@/features/saves/state/selection";
import { usePrefs } from "@/shared/state/prefs";

interface CardActions {
  multiSelectActive: boolean;
  handleCardClick: (id: string, e: React.MouseEvent) => void;
  handleCardPick: (id: string, e: React.MouseEvent) => void;
  handleCardAuxClick: (id: string, e: React.MouseEvent) => void;
  focus: (id: string) => void;
  onDragOver: (e: React.DragEvent) => void;
  onDrop: (e: React.DragEvent) => Promise<void>;
}

export function useCardActions(
  filteredIds: ReadonlyArray<string>,
  mode: SaveListMode,
  sourceFilter: string,
  importFolder?: PasteImportTarget,
): CardActions {
  const [viewer] = usePrefs("viewer");
  const multiSelectActive = useSelectionActive();
  /** Cards read these callbacks through context, so a new id list must not make new callbacks and re-render every card. */
  const idsRef = useRef(filteredIds);
  useLayoutEffect(() => {
    idsRef.current = filteredIds;
  });

  const focus = useCallback(
    (id: string) => {
      runViewerAction(id, viewer.doubleClickAction);
    },
    [viewer.doubleClickAction],
  );

  const handleCardAuxClick = useCallback(
    (id: string, e: React.MouseEvent) => {
      if (e.button !== 1) return;
      e.preventDefault();
      runViewerAction(id, viewer.middleClickAction);
    },
    [viewer.middleClickAction],
  );

  const handleCardClick = useCallback(
    (id: string, e: React.MouseEvent) => {
      if (isPeekClick(e, viewer.peekClick)) {
        e.preventDefault();
        requestQuickPreview(id, { peek: true });
        return;
      }
      const meta = e.metaKey || e.ctrlKey;
      const shift = e.shiftKey;
      if (meta || shift) e.preventDefault();
      clickSave(id, { meta, shift }, idsRef.current);
    },
    [viewer.peekClick],
  );

  const handleCardPick = useCallback((id: string, e: React.MouseEvent) => {
    pickSave(id, { shift: e.shiftKey }, idsRef.current);
  }, []);

  /** Before paint, so a grid that just mounted never shows beside the Save another page left selected. */
  useLayoutEffect(() => {
    void mode;
    void sourceFilter;
    clearSaveSelection();
  }, [mode, sourceFilter]);

  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const el = document.activeElement;
      if (
        isHTMLElement(el) &&
        (el.isContentEditable ||
          el.tagName === "TEXTAREA" ||
          el.tagName === "INPUT")
      ) {
        return;
      }

      const data = e.clipboardData;
      if (!data) return;
      const plan = pasteImportOf(data);
      if (!plan) return;
      e.preventDefault();
      void runPasteImport(plan, importFolder);
    };

    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [importFolder]);

  const onDragOver = useCallback((e: React.DragEvent) => {
    if (!e.dataTransfer || isLibrarySaveDrag(e.dataTransfer)) return;
    if (canImportDrop(e.dataTransfer.types ?? [])) {
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
    }
  }, []);

  const onDrop = useCallback(
    async (e: React.DragEvent) => {
      e.preventDefault();
      const dt = e.dataTransfer;
      if (!dt || isLibrarySaveDrag(dt)) return;

      const plan = pasteImportOf(dt);
      if (plan && plan.kind !== "clipboard") {
        await runPasteImport(plan, importFolder);
      } else {
        notifyUnsupportedDrop();
      }
    },
    [importFolder],
  );

  return {
    multiSelectActive,
    handleCardClick,
    handleCardPick,
    handleCardAuxClick,
    focus,
    onDragOver,
    onDrop,
  };
}
