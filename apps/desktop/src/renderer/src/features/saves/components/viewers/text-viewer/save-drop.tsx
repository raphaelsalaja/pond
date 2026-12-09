import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import {
  $createRangeSelection,
  $createTextNode,
  $getNearestNodeFromDOMNode,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isRangeSelection,
  $isRootNode,
  $isTextNode,
  $setSelection,
  COMMAND_PRIORITY_CRITICAL,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
} from "lexical";
import type { LexicalNode, RangeSelection } from "lexical";
import { useEffect } from "react";
import { SAVE_DRAG_TYPE, saveDropIds } from "@/features/saves/lib/start-drag";
import { displayTitleForSave } from "@/features/saves/lib/text";
import { pool } from "@/features/saves/state/pool";
import { $createSaveMentionNode } from "./save-mention";

/** A Save dragged from the Library. An Option drag carries its file instead, which the Note's files plugin stores. */
function carriesSaves(transfer: DataTransfer | null): transfer is DataTransfer {
  return Array.from(transfer?.types ?? []).includes(SAVE_DRAG_TYPE);
}

/** Puts the selection where the pointer let go, or at the end when that is outside the text. */
function $selectPoint(x: number, y: number, root: HTMLElement | null): void {
  const caret = document.caretPositionFromPoint(x, y);
  const node =
    caret && root?.contains(caret.offsetNode)
      ? $getNearestNodeFromDOMNode(caret.offsetNode)
      : null;
  if (!caret || !node || $isRootNode(node)) {
    $getRoot().selectEnd();
    return;
  }
  const selection = $createRangeSelection();
  if ($isTextNode(node)) {
    const offset = Math.min(caret.offset, node.getTextContentSize());
    selection.anchor.set(node.getKey(), offset, "text");
    selection.focus.set(node.getKey(), offset, "text");
  } else if ($isElementNode(node)) {
    const offset = Math.min(caret.offset, node.getChildrenSize());
    selection.anchor.set(node.getKey(), offset, "element");
    selection.focus.set(node.getKey(), offset, "element");
  } else {
    const parent = node.getParentOrThrow();
    const offset = node.getIndexWithinParent() + 1;
    selection.anchor.set(parent.getKey(), offset, "element");
    selection.focus.set(parent.getKey(), offset, "element");
  }
  $setSelection(selection);
}

/** One mention per Save, with a space between them, the way `@` writes one. */
function $mentions(ids: ReadonlyArray<string>): Array<LexicalNode> {
  return ids.flatMap((id, index) => {
    const save = pool.get(id);
    if (!save) return [];
    const mention = $createSaveMentionNode(
      id,
      displayTitleForSave(save) || "Untitled",
    );
    return index === 0 ? [mention] : [$createTextNode(" "), mention];
  });
}

/** A drop lands between letters as often as between words, so the mentions get a space from any word they touch. */
function $spaced(
  nodes: Array<LexicalNode>,
  selection: RangeSelection,
): Array<LexicalNode> {
  const { anchor } = selection;
  const node = anchor.getNode();
  if (!$isTextNode(node)) return nodes;
  const text = node.getTextContent();
  const before = text.slice(anchor.offset - 1, anchor.offset);
  const after = text.slice(anchor.offset, anchor.offset + 1);
  return [
    ...(before && !/\s/.test(before) ? [$createTextNode(" ")] : []),
    ...nodes,
    ...(after && !/\s/.test(after) ? [$createTextNode(" ")] : []),
  ];
}

/**
 * Dropping Saves dragged from the Library writes a `pond://item/<id>` mention
 * of each where the pointer let go, then hands focus to the Note.
 */
export function SaveDropPlugin({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(
    () =>
      mergeRegister(
        editor.registerCommand(
          DRAGOVER_COMMAND,
          (event) => {
            if (!carriesSaves(event.dataTransfer)) return false;
            event.preventDefault();
            event.dataTransfer.dropEffect = "copy";
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
        editor.registerCommand(
          DROP_COMMAND,
          (event) => {
            if (!carriesSaves(event.dataTransfer)) return false;
            event.preventDefault();
            const ids = saveDropIds(event.dataTransfer).filter(
              (id) => id !== saveId,
            );
            if (ids.length === 0) return true;
            const { clientX, clientY } = event;
            editor.update(() => {
              const nodes = $mentions(ids);
              if (nodes.length === 0) return;
              $selectPoint(clientX, clientY, editor.getRootElement());
              const selection = $getSelection();
              if (!$isRangeSelection(selection)) return;
              selection.insertNodes($spaced(nodes, selection));
            });
            editor.focus();
            return true;
          },
          COMMAND_PRIORITY_CRITICAL,
        ),
      ),
    [editor, saveId],
  );

  return null;
}
