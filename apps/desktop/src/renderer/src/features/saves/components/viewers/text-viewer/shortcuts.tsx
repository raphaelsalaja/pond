import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  COMMAND_PRIORITY_NORMAL,
  FORMAT_TEXT_COMMAND,
  KEY_DOWN_COMMAND,
} from "lexical";
import { useEffect } from "react";
import {
  $applyTypedBlockShortcut,
  $toggleChecklistItem,
  applyNoteBlock,
  insertNoteFiles,
  OPEN_NOTE_LINK_COMMAND,
} from "./commands";
import type { NoteBlock } from "./commands";

function isMod(event: KeyboardEvent): boolean {
  return event.metaKey || event.ctrlKey;
}

export function NoteShortcuts() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    return editor.registerCommand(
      KEY_DOWN_COMMAND,
      (event) => {
        if (event.key === " " && !isMod(event) && !event.altKey) {
          let applied = false;
          editor.update(() => {
            applied = $applyTypedBlockShortcut();
          });
          if (applied) {
            event.preventDefault();
            return true;
          }
        }
        if (event.altKey && event.shiftKey && event.code === "Period") {
          event.preventDefault();
          applyNoteBlock(editor, "quote");
          return true;
        }
        if (!isMod(event)) return false;
        const key = event.key.toLowerCase();
        if (event.altKey) {
          const block: NoteBlock | null =
            event.code === "Digit0"
              ? "paragraph"
              : event.code === "Digit1"
                ? "h1"
                : event.code === "Digit2"
                  ? "h2"
                  : event.code === "Digit3"
                    ? "h3"
                    : event.code === "Digit4"
                      ? "h4"
                      : null;
          if (block) {
            event.preventDefault();
            applyNoteBlock(editor, block);
            return true;
          }
        }
        if (key === "enter" && !event.altKey) {
          let toggled = false;
          editor.update(() => {
            toggled = $toggleChecklistItem();
          });
          if (toggled) {
            event.preventDefault();
            return true;
          }
        }
        if (event.shiftKey) {
          if (event.code === "Minus") {
            event.preventDefault();
            applyNoteBlock(editor, "hr");
            return true;
          }
          if (key === "x") {
            event.preventDefault();
            editor.dispatchCommand(FORMAT_TEXT_COMMAND, "strikethrough");
            return true;
          }
          if (event.code === "Digit8") {
            event.preventDefault();
            applyNoteBlock(editor, "bullet");
            return true;
          }
          if (event.code === "Digit9") {
            event.preventDefault();
            applyNoteBlock(editor, "number");
            return true;
          }
          if (event.code === "Digit7") {
            event.preventDefault();
            applyNoteBlock(editor, "check");
            return true;
          }
          if (event.code === "Digit6") {
            event.preventDefault();
            applyNoteBlock(editor, "collapse");
            return true;
          }
          if (event.code === "Backslash") {
            event.preventDefault();
            applyNoteBlock(editor, "code");
            return true;
          }
          if (key === "u") {
            event.preventDefault();
            void insertNoteFiles(editor);
            return true;
          }
          if (key === "s") {
            event.preventDefault();
            editor.dispatchCommand(FORMAT_TEXT_COMMAND, "strikethrough");
            return true;
          }
        }
        if (key === "u" && !event.shiftKey) {
          event.preventDefault();
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "underline");
          return true;
        }
        if (key === "e") {
          event.preventDefault();
          editor.dispatchCommand(FORMAT_TEXT_COMMAND, "code");
          return true;
        }
        if (key === "k") {
          event.preventDefault();
          editor.dispatchCommand(OPEN_NOTE_LINK_COMMAND, undefined);
          return true;
        }
        return false;
      },
      COMMAND_PRIORITY_NORMAL,
    );
  }, [editor]);

  return null;
}
