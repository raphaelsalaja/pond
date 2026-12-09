import { IconMap } from "@pond/icons";
import { Button, Tooltip } from "@pond/ui";
import { openExplore } from "@/features/explore/lib/open-explore";

/** Opens the map of what the Library is showing: all of it, or the current Folder. */
export function ExploreButton({ folderId }: { folderId?: string }) {
  return (
    <Tooltip label="Explore">
      <Button
        icon
        size="sm"
        variant="ghost"
        aria-label={folderId ? "Explore Folder" : "Explore Library"}
        onClick={() => openExplore(folderId)}
      >
        <IconMap />
      </Button>
    </Tooltip>
  );
}
