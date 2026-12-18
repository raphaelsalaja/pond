import { Select } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useView } from "@/features/library/hooks/use-view";
import type { LayoutValue } from "@/features/library/lib/view-prefs";
import { ViewMenuRow } from "../row";

const t = messages("libraryMenus");

const OPTIONS: Array<{ value: LayoutValue; label: string }> = [
  { value: "waterfall", label: t("viewLayoutWaterfallLabel") },
  { value: "grid", label: t("viewLayoutGridLabel") },
  { value: "justified", label: t("viewLayoutJustifiedLabel") },
  { value: "list", label: t("viewLayoutListLabel") },
];

export function LayoutSection() {
  const { state, actions } = useView();

  return (
    <Select.Root
      items={OPTIONS}
      value={state.layout}
      onValueChange={(value) => {
        if (value !== null) actions.setLayout(value);
      }}
    >
      <ViewMenuRow.Root>
        <Select.Label className={ViewMenuRow.Label}>
          {t("viewLayoutLabel")}
        </Select.Label>
        <Select.Trigger size="sm" className={ViewMenuRow.Select}>
          <Select.Value />
        </Select.Trigger>
      </ViewMenuRow.Root>
      <Select.Portal>
        <Select.Positioner align="end" sideOffset={6}>
          <Select.Popup>
            <Select.Items items={OPTIONS} />
          </Select.Popup>
        </Select.Positioner>
      </Select.Portal>
    </Select.Root>
  );
}
