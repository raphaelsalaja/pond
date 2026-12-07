import type { Save } from "@/features/saves/types";

/** The line a Note row reads under its title: the first line of text, without Markdown marks. */
export function noteFirstLine(
  body: string | null | undefined,
  title?: string | null,
): string {
  const heading = title?.trim().toLowerCase();
  let fenced = false;
  for (const raw of (body ?? "").split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("```") || line.startsWith("~~~")) {
      fenced = !fenced;
      continue;
    }
    if (fenced || !line || /^(-{3,}|\*{3,}|_{3,})$/.test(line)) continue;
    const text = line
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s*/, "")
      .replace(/^([-*+]|\d+[.)])\s+/, "")
      .replace(/^\[[ xX]\]\s+/, "")
      .replaceAll(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replaceAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) =>
        String(label ?? target),
      )
      .replaceAll(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replaceAll(/[*_~`]+/g, "")
      .replaceAll(/\s+/g, " ")
      .trim();
    if (!text) continue;
    if (heading && line.startsWith("#") && text.toLowerCase() === heading) {
      continue;
    }
    return text;
  }
  return "";
}

/** When a Note last changed; one never edited changed when it was made. */
export function noteEditedAt(
  save: Pick<Save, "editedAt" | "createdAt">,
): number {
  return save.editedAt ?? save.createdAt;
}
