import { IconTriangleWarning } from "@pond/icons";
import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import {
  saveHasSensitiveResult,
  saveMarkedSensitive,
  setSensitiveDecision,
} from "@/features/saves/lib/sensitive-decision";
import type { Save } from "@/features/saves/types";
import { glyph } from "./shared";

const t = messages("saveMenu");

export function sensitiveContentMenuItem(input: {
  ids: ReadonlyArray<string>;
  saves: ReadonlyArray<Save>;
  allTrashed: boolean;
}): MenuItemSpec {
  const visible = !input.allTrashed && input.saves.some(saveHasSensitiveResult);
  return {
    type: "checkbox",
    label: t("sensitiveContentLabel"),
    icon: glyph(IconTriangleWarning),
    indicator: "check",
    keywords: "sensitive nsfw safety not sensitive override clear",
    hidden: !visible,
    checked: input.saves.some(saveMarkedSensitive),
    onCheckedChange: (checked) => {
      void setSensitiveDecision(input.ids, checked);
    },
  };
}
