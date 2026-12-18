import { IconDots as Ellipsis } from "@pond/icons";
import { Menu } from "@pond/ui";
import { messages } from "@shared/i18n";
import { useState } from "react";
import {
  buildSaveDetailMenu,
  loadOpenWithApps,
  openWithKind,
  peekOpenWithApps,
} from "@/features/saves/lib/menu";
import type { OpenWithApp } from "@/features/saves/lib/menu";
import type { Save } from "@/features/saves/types";
import { SpecMenu } from "@/shared/components/spec-context-menu";

const t = messages("saveDetails");
const saveMenu = messages("saveMenu");

export function KebabMenu({
  save,
  fileIndex = null,
}: {
  save: Save;
  fileIndex?: number | null;
}) {
  const [openWithApps, setOpenWithApps] = useState<Array<OpenWithApp>>([]);

  return (
    <SpecMenu
      search
      searchLabel={saveMenu("searchSaveOperationsHint")}
      minWidth="280px"
      buildItems={() => {
        const peeked = peekOpenWithApps(openWithKind(save, fileIndex));
        return buildSaveDetailMenu(save, {
          clipboardEmpty: true,
          fileIndex,
          openWithApps: peeked.length ? peeked : openWithApps,
          opened: true,
        });
      }}
      onOpen={() => {
        void loadOpenWithApps({
          ids: [save.id],
          fileIndex,
          kind: openWithKind(save, fileIndex),
          onApps: setOpenWithApps,
        });
      }}
    >
      <Menu.Trigger
        variant="ghost"
        size="sm"
        icon
        aria-label={t("saveActionsLabel")}
      >
        <Ellipsis />
      </Menu.Trigger>
    </SpecMenu>
  );
}
