import type { MenuItemSpec } from "@pond/ui";
import { useDataTable } from "@pond/ui/data-table";
import { messages } from "@shared/i18n";
import type { QueryClient } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { useCommandContext } from "@/features/library";
import type { AccountRow } from "@/features/sources/hooks/use-accounts";
import { useAccounts } from "@/features/sources/hooks/use-accounts";
import { sourceDetail } from "@/features/sources/state/source-detail";
import { sourcesSelection } from "@/features/sources/state/sources-selection";
import { SpecContextMenu } from "@/shared/components/spec-context-menu";
import { buildFolderMenu } from "./lib/folder-menu";
import type { SourceTableRow } from "./lib/helpers";
import { buildSourceMenu, contextMenuSources } from "./lib/menu";

const t = messages("sources");

interface MenuDeps {
  accounts: ReadonlyArray<AccountRow>;
  client: QueryClient;
}

function buildRowsMenu(
  rows: ReadonlyArray<SourceTableRow>,
  { accounts, client }: MenuDeps,
): Array<MenuItemSpec> {
  const [first] = rows;
  if (rows.length === 1 && first?.entry.kind === "folder") {
    return buildFolderMenu(
      {
        id: first.entry.row.id,
        name: first.name,
        path: first.entry.row.path,
        imported: first.items,
        watching: first.entry.row.enabled,
        mode: first.entry.row.mode,
        remote: first.entry.row.remote?.kind,
        problem: first.entry.row.problem,
      },
      () => void client.invalidateQueries({ queryKey: ["watched-folder"] }),
    );
  }
  return buildSourceMenu(rows, {
    accounts,
    onChanged: sourceDetail.changed,
  });
}

interface SourcesContextMenuProps {
  row: SourceTableRow;
  children: ReactElement;
}

export function SourcesContextMenu({ row, children }: SourcesContextMenuProps) {
  const { selectionStore, actions } = useDataTable<SourceTableRow>();
  const { accounts } = useAccounts();
  const client = useQueryClient();
  return (
    <SpecContextMenu
      onOpen={() => {
        if (selectionStore.state.selectedIds.has(row.id)) return;
        actions.replaceSelection([row.id]);
      }}
      buildItems={() =>
        buildRowsMenu(
          row.entry.kind === "folder" ? [row] : contextMenuSources(row),
          { accounts, client },
        )
      }
    >
      {children}
    </SpecContextMenu>
  );
}

/** Offers the selected rows' context menu in the command menu. */
export function useSourcesCommandContext(): void {
  const { accounts } = useAccounts();
  const client = useQueryClient();
  const selectedCount = sourcesSelection.useSize();
  useCommandContext(
    t("selectedSourcesLabel"),
    selectedCount > 0
      ? () => buildRowsMenu(sourcesSelection.snapshot(), { accounts, client })
      : null,
  );
}
