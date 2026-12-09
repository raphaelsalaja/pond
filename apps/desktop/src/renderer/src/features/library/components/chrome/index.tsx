import { Input } from "@pond/ui";
import { ExploreButton } from "@/features/explore";
import { FilterToggle } from "@/features/library/components/filter-menu";
import { ViewMenu } from "@/features/library/components/view-menu";
import { useLibraryNav } from "@/features/library/state/library-chrome";
import { SearchComposer } from "@/features/search";
import { SearchChrome } from "@/shared/components/search-chrome";
import { destinationControls } from "@/shared/lib/library-nav";

interface LibrarySearchProps {
  className?: string;
}

export function LibrarySearch({ className }: LibrarySearchProps) {
  return (
    <SearchChrome.Shell className={className}>
      <Input.Editor>
        <SearchComposer />
      </Input.Editor>
    </SearchChrome.Shell>
  );
}

export function LibrarySearchActions() {
  const nav = useLibraryNav();
  return (
    <SearchChrome.Actions>
      {destinationControls(nav).chrome ? (
        <>
          <FilterToggle />
          <ViewMenu />
        </>
      ) : null}
      {nav?.kind === "all" ? <ExploreButton /> : null}
      {nav?.kind === "folder" ? <ExploreButton folderId={nav.id} /> : null}
    </SearchChrome.Actions>
  );
}
