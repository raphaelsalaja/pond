import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { mergeRegister } from "@lexical/utils";
import {
  COMMAND_PRIORITY_HIGH,
  DRAGOVER_COMMAND,
  DROP_COMMAND,
  PASTE_COMMAND,
} from "lexical";
import { useEffect } from "react";
import { addFilesToNote, setNoteFolder } from "./commands";

function droppedPaths(files: FileList | undefined): Array<string> {
  return Array.from(files ?? [])
    .map((file) => window.pond.pathForFile(file))
    .filter((path) => path.length > 0);
}

/**
 * Stores pasted and dropped files in the Note's folder and links them, so a
 * screenshot pasted into a Note lives with it in the Library.
 */
export function NoteFilesPlugin({ saveId }: { saveId: string }) {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    setNoteFolder(editor, saveId);
    return mergeRegister(
      () => setNoteFolder(editor, null),
      editor.registerCommand(
        PASTE_COMMAND,
        (event) => {
          const data = "clipboardData" in event ? event.clipboardData : null;
          const files = Array.from(data?.files ?? []);
          if (files.length === 0) return false;
          event.preventDefault();
          const paths = droppedPaths(data?.files);
          void addFilesToNote(
            editor,
            paths.length ? { paths } : { clipboard: true },
            "media",
          );
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        DRAGOVER_COMMAND,
        (event) => {
          if (!event.dataTransfer?.types.includes("Files")) return false;
          event.preventDefault();
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
      editor.registerCommand(
        DROP_COMMAND,
        (event) => {
          const paths = droppedPaths(event.dataTransfer?.files);
          if (paths.length === 0) return false;
          event.preventDefault();
          void addFilesToNote(editor, { paths }, "media");
          return true;
        },
        COMMAND_PRIORITY_HIGH,
      ),
    );
  }, [editor, saveId]);

  return null;
}
