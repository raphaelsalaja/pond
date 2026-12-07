import { $isListItemNode } from "@lexical/list";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { isElement } from "@pond/ui/dom";
import {
  $getNearestNodeFromDOMNode,
  SKIP_DOM_SELECTION_TAG,
  SKIP_SELECTION_FOCUS_TAG,
} from "lexical";
import type { LexicalEditor } from "lexical";
import { useEffect } from "react";

/** A checklist item whose marker sits under the pointer, or null. */
function checklistItemAt(event: MouseEvent): HTMLElement | null {
  const target = event.target;
  if (!isElement(target)) return null;
  const item = target.closest<HTMLElement>('li[role="checkbox"]');
  if (!item || item !== target) return null;
  const marker = getComputedStyle(item, "::before");
  const rect = item.getBoundingClientRect();
  const left = rect.left + (Number.parseFloat(marker.left) || 0);
  const right = Math.max(
    left + (Number.parseFloat(marker.width) || 0),
    rect.left,
  );
  return event.clientX >= left && event.clientX <= right ? item : null;
}

/**
 * Ticks a checklist item in a read-only Note. The editor stays read-only;
 * only the item's checked state changes, and the persist plugin writes it.
 */
export function PreviewChecklistPlugin({ onToggle }: { onToggle: () => void }) {
  const [editor] = useLexicalComposerContext();
  useEffect(
    () =>
      editor.registerRootListener((root) =>
        root ? listenForTicks(editor, root, onToggle) : undefined,
      ),
    [editor, onToggle],
  );
  return null;
}

function listenForTicks(
  editor: LexicalEditor,
  root: HTMLElement,
  onToggle: () => void,
): () => void {
  const onClick = (event: MouseEvent) => {
    const item = checklistItemAt(event);
    if (!item) return;
    event.preventDefault();
    onToggle();
    editor.update(
      () => {
        const node = $getNearestNodeFromDOMNode(item);
        if ($isListItemNode(node)) node.toggleChecked();
      },
      { tag: [SKIP_DOM_SELECTION_TAG, SKIP_SELECTION_FOCUS_TAG] },
    );
  };
  root.addEventListener("click", onClick);
  return () => root.removeEventListener("click", onClick);
}
