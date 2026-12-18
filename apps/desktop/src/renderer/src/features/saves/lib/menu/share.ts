import { IconShare } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { CAN_SHARE } from "@/shared/lib/platform";
import { notify } from "@/shared/lib/toast";
import { glyph } from "./shared";
import type { SaveMenuContext } from "./types";

const t = messages("saveMenu");

export function buildShareItem({
  save,
  batch,
  hasFiles,
  fileIndex,
}: SaveMenuContext): MenuItemSpec {
  return {
    label: t("shareLabel"),
    icon: glyph(IconShare),
    hidden: !CAN_SHARE || !hasFiles || batch,
    onClick: () => {
      void window.pond
        .query("saves.share", {
          id: save.id,
          fileIndex: fileIndex ?? undefined,
        })
        .then((result) => {
          if (!result.ok) {
            notify({
              id: "share",
              title: result.error ?? t("shareFailedMessage"),
            });
          }
        });
    },
  };
}
