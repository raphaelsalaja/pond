import type { Folder } from "@pond/schema/db";
import { PickerPanel } from "@pond/ui";
import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { recentFolderIds } from "@/features/library/lib/recent-folders";
import { REVIEW_FOLDER_SLOTS } from "@/features/library/lib/review-queue";
import {
  useFolderMemberships,
  useFolders,
} from "@/features/library/state/folders";
import { FolderMenu } from "@/features/saves";
import type { FolderMenuItem } from "@/features/saves";
import { usePrefs } from "@/shared/state/prefs";

export type FolderChoice = Pick<Folder, "id" | "name">;

/** Recent folders are read once per Review, so the number keys never move while you file. */
export function useReviewFolders(): Array<Folder> {
  const folders = useFolders();
  const [recent] = useState(recentFolderIds);
  return useMemo(() => {
    const rank = new Map(recent.map((id, index) => [id, index]));
    const order = (folder: Folder) => rank.get(folder.id) ?? recent.length;
    const sorted = [...folders].sort((a, b) => order(a) - order(b));
    return sorted.slice(0, REVIEW_FOLDER_SLOTS);
  }, [folders, recent]);
}

interface ReviewFolderPickerProps {
  saveId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFile: (folder: FolderChoice) => void;
  trigger: ReactElement;
}

export function ReviewFolderPicker({
  saveId,
  open,
  onOpenChange,
  onFile,
  trigger,
}: ReviewFolderPickerProps) {
  const folders = useFolders();
  const memberships = useFolderMemberships();
  const [folderViews] = usePrefs("folderViews");
  const current = saveId ? (memberships[saveId] ?? []) : [];
  const items: Array<FolderMenuItem> = folders.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    icon: folderViews[folder.id]?.icon,
    color: folder.color,
    count: current.includes(folder.id) ? 1 : 0,
  }));

  function file(folder: FolderChoice) {
    onOpenChange(false);
    onFile(folder);
  }

  return (
    <PickerPanel.Root open={open} onOpenChange={onOpenChange}>
      <PickerPanel.Trigger render={trigger} />
      <PickerPanel.Portal>
        <PickerPanel.Positioner side="top">
          <PickerPanel.Popup aria-label="Choose Folder">
            <FolderMenu
              folders={items}
              selectionSize={1}
              selection="single"
              onToggle={(item) => file(item)}
              onCreate={async (name) => {
                const created = await window.pond.query("folders.create", {
                  name: name.trim(),
                });
                file({ id: created.id, name: name.trim() });
              }}
            />
          </PickerPanel.Popup>
        </PickerPanel.Positioner>
      </PickerPanel.Portal>
    </PickerPanel.Root>
  );
}
