import { IconGrid, IconRefresh } from "@pond/icons";
import { messages } from "@shared/i18n";
import { viewAccountItems } from "@/features/library";
import { canFetchNewSaves } from "@/features/sources/lib/source-menu";
import { sourcesSelection } from "@/features/sources/state/sources-selection";
import { SelectionBar } from "@/shared/components/selection-bar";
import type { SourceTableRow } from "../lib/helpers";

const t = messages("sources");

function isRemote(row: SourceTableRow): boolean {
  return row.entry.kind !== "folder";
}

function canFetch(row: SourceTableRow): boolean {
  if (row.entry.kind === "folder") return false;
  return canFetchNewSaves({
    model: row.model,
    importPending:
      row.entry.kind === "account" ? row.entry.row.sync.importPending : false,
  });
}

export function SourceSelectionBar() {
  const rows = sourcesSelection.useRows();
  const remote = rows.filter(isRemote);
  const fetchable = rows.filter(canFetch);
  return (
    <SelectionBar.Root
      label={t("selectedSourcesLabel")}
      count={rows.length}
      onClear={() => sourcesSelection.clear()}
    >
      <SelectionBar.Action
        label={t("showSavedItemsLabel")}
        disabled={remote.length === 0}
        onClick={() => viewAccountItems(remote.map((row) => row.id))}
      >
        <IconGrid />
      </SelectionBar.Action>
      <SelectionBar.Action
        label={t("fetchNewSavesLabel")}
        disabled={fetchable.length === 0}
        onClick={() => {
          for (const row of fetchable) void window.pond.syncRunNow(row.id);
        }}
      >
        <IconRefresh />
      </SelectionBar.Action>
    </SelectionBar.Root>
  );
}
