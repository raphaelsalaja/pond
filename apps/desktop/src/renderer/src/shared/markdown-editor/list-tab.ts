import { $isListItemNode } from "@lexical/list";
import { $findMatchingParent } from "@lexical/utils";
import {
  $getSelection,
  $isRangeSelection,
  COMMAND_PRIORITY_NORMAL,
  defineExtension,
  INDENT_CONTENT_COMMAND,
  KEY_TAB_COMMAND,
  OUTDENT_CONTENT_COMMAND,
} from "lexical";

/** Tab in a list item always indents; upstream only indents at block start, else inserts a literal tab.
 * @remarks First items swallow the key because nesting them creates a phantom empty parent. */
export const ListTabIndentationExtension = defineExtension({
  name: "@pond/markdown-editor/list-tab-indentation",
  register: (editor) =>
    editor.registerCommand(
      KEY_TAB_COMMAND,
      (event) => {
        const selection = $getSelection();
        if (!$isRangeSelection(selection)) {
          return false;
        }
        const item = $findMatchingParent(
          selection.anchor.getNode(),
          $isListItemNode,
        );
        if (!item) {
          return false;
        }
        event.preventDefault();
        if (event.shiftKey) {
          editor.dispatchCommand(OUTDENT_CONTENT_COMMAND, undefined);
          return true;
        }
        if (item.getPreviousSibling() === null) {
          return true;
        }
        editor.dispatchCommand(INDENT_CONTENT_COMMAND, undefined);
        return true;
      },
      COMMAND_PRIORITY_NORMAL,
    ),
});
