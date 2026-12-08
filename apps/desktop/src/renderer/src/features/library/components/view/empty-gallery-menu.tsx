import type { MenuItemSpec } from "@pond/ui";
import { buildNewMenuItems } from "@/features/library/components/new-menu/spec";
import { blankDocuments } from "@/features/library/state/blank-documents";

/** Inside a Folder, the background menu acts on that Folder rather than the whole Library. */
export function buildEmptyGalleryMenu(folderId?: string): Array<MenuItemSpec> {
  void blankDocuments.refresh();
  return buildNewMenuItems(
    blankDocuments.kinds(),
    blankDocuments.icons(),
    folderId,
  );
}
