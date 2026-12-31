import { resolvePaths } from "../paths";

interface DraggedFile {
  id: string;
  path: string;
}

/** The last drag Pond started, and the Library its Saves are in. */
interface SaveDrag {
  libraryId: string;
  files: ReadonlyArray<DraggedFile>;
}

let dragged: SaveDrag = { libraryId: "", files: [] };

/** Notes the Saves being dragged out of the Library the caller is in. */
export function rememberSaveDrag(files: ReadonlyArray<DraggedFile>): void {
  dragged = { libraryId: resolvePaths().libraryId, files: [...files] };
}

/**
 * Native drags carry only file paths, so a drop resolves to Saves only when it matches the
 * last drag Pond started, and only in the Library those Saves are in. Dropped on another
 * Library's window they are files to import: their ids mean nothing there.
 */
export function resolveSaveDrop(paths: ReadonlyArray<string>): Array<string> {
  if (dragged.libraryId !== resolvePaths().libraryId) return [];
  const byPath = new Map(dragged.files.map((file) => [file.path, file.id]));
  const ids = paths.flatMap((path) => {
    const id = byPath.get(path);
    return id ? [id] : [];
  });
  return [...new Set(ids)];
}
