import { EmptyState } from "@pond/ui";
import { FolderIcon } from "@pond/icons";
import { saveCount } from "../../lib/count.ts";

interface FoldersProps {
  folders: { id: string; name: string; saves: number }[];
}

export function Folders({ folders }: FoldersProps) {
  if (folders.length === 0) {
    return <EmptyState icon={FolderIcon} title="No Folders" description="Group Saves that belong together." />;
  }
  return (
    <ul>
      {folders.map((folder) => (
        <li key={folder.id}>
          {folder.name} <span>{saveCount(folder.saves)}</span>
        </li>
      ))}
    </ul>
  );
}
