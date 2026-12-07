import type { Folder } from "@pond/schema/db";
import { PickerPanel } from "@pond/ui";
import { useMemo, useState } from "react";
import type { ReactElement, RefObject } from "react";
import { recentFolderIds } from "@/features/library/lib/recent-folders";
import { REVIEW_FOLDER_SLOTS } from "@/features/library/lib/review-queue";
import {
  folders,
  useFolderMemberships,
  useFolders,
} from "@/features/library/state/folders";
import { FolderMenu } from "@/features/saves";
import type { FolderMenuItem } from "@/features/saves";
import { usePrefs } from "@/shared/state/prefs";

export type FolderChoice = Pick<Folder, "id" | "name">;

/** Recent folders are read once per Review, so the number keys never move while you file. */
export function useReviewFolders(): Array<Folder> {
  const rows = useFolders();
  const [recent] = useState(recentFolderIds);
  return useMemo(() => {
    const rank = new Map(recent.map((id, index) => [id, index]));
    const order = (folder: Folder) => rank.get(folder.id) ?? recent.length;
    const sorted = [...rows].sort((a, b) => order(a) - order(b));
    return sorted.slice(0, REVIEW_FOLDER_SLOTS);
  }, [rows, recent]);
}

interface ReviewFolderPickerProps {
  saveId: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onFile: (folders: ReadonlyArray<FolderChoice>) => void;
  trigger: ReactElement;
  side?: "top" | "bottom";
  /** Where focus goes when the picker closes; the trigger by default. */
  finalFocus?: RefObject<HTMLElement | null>;
}

/** A click files into one folder; Select Multiple stages several and files them together, like Add to Multiple Folders. */
export function ReviewFolderPicker({
  saveId,
  open,
  onOpenChange,
  onFile,
  trigger,
  side = "top",
  finalFocus,
}: ReviewFolderPickerProps) {
  const rows = useFolders();
  const memberships = useFolderMemberships();
  const [folderViews] = usePrefs("folderViews");
  const [staged, setStaged] = useState<ReadonlySet<string> | null>(null);
  const current = saveId ? (memberships[saveId] ?? []) : [];
  const items: Array<FolderMenuItem> = rows.map((folder) => ({
    id: folder.id,
    name: folder.name,
    parentId: folder.parentId,
    icon: folderViews[folder.id]?.icon,
    color: folder.color,
    count: current.includes(folder.id) ? 1 : 0,
  }));

  function changeOpen(next: boolean) {
    if (!next) setStaged(null);
    onOpenChange(next);
  }

  function file(choices: ReadonlyArray<FolderChoice>) {
    changeOpen(false);
    onFile(choices);
  }

  function toggleStaged(folder: FolderMenuItem) {
    setStaged((value) => {
      const next = new Set(value);
      if (next.has(folder.id)) next.delete(folder.id);
      else next.add(folder.id);
      return next;
    });
  }

  function applyStaged() {
    if (!staged?.size) return;
    const names = new Map(rows.map((folder) => [folder.id, folder.name]));
    file([...staged].map((id) => ({ id, name: names.get(id) ?? "Folder" })));
  }

  return (
    <PickerPanel.Root
      open={open}
      onOpenChange={(next, details) => {
        if (!next && staged && details.reason === "escape-key") {
          details.cancel();
          setStaged(null);
          return;
        }
        changeOpen(next);
      }}
    >
      <PickerPanel.Trigger render={trigger} />
      <PickerPanel.Portal>
        <PickerPanel.Positioner side={side}>
          <PickerPanel.Popup
            aria-label="Choose Folders"
            finalFocus={finalFocus}
          >
            <FolderMenu
              folders={items}
              selectionSize={1}
              selection={staged ? "multiple" : "single"}
              onToggle={(item) => file([item])}
              onCreate={async (name) => {
                const created = await window.pond.query("folders.create", {
                  name: name.trim(),
                });
                if (!staged) {
                  file([{ id: created.id, name: created.name }]);
                  return;
                }
                await folders.refresh();
                setStaged((value) => new Set(value).add(created.id));
              }}
              onStartBatch={() => setStaged(new Set())}
              batch={
                staged
                  ? {
                      staged,
                      onToggle: toggleStaged,
                      onApply: applyStaged,
                      onCancel: () => setStaged(null),
                    }
                  : undefined
              }
            />
          </PickerPanel.Popup>
        </PickerPanel.Positioner>
      </PickerPanel.Portal>
    </PickerPanel.Root>
  );
}
