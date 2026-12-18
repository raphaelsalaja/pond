import type { MenuItemSpec } from "@pond/ui";
import { messages } from "@shared/i18n";
import { createElement } from "react";
import type { ComponentType, ReactElement } from "react";
import { notify } from "@/shared/lib/toast";

const t = messages("saveMenu");

export function glyph(Icon: ComponentType): ReactElement {
  return createElement(Icon);
}

export function submenuHidden(items: Array<MenuItemSpec>): boolean {
  return items.every(
    (item) =>
      item.type === "separator" ||
      item.type === "custom" ||
      Boolean("hidden" in item && item.hidden),
  );
}

export function notifyCopy(result: { ok: boolean; message: string }): void {
  if (!result.ok) return;
  notify({ id: "copy-selection", title: result.message });
}

/** Follows a result with the sentences that qualify it, joined the way the language joins sentences. */
export function withNotes(
  summary: string,
  notes: ReadonlyArray<string>,
): string {
  const [first, ...rest] = notes;
  if (first === undefined) return summary;
  const joined = rest.reduce(
    (all, note) => t("notesJoinMessage", { first: all, second: note }),
    first,
  );
  return t("summaryWithNotesMessage", { summary, notes: joined });
}
