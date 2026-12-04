import type { ListKind } from "@pond/schema/list-kinds";
import type { ExportEntry, ExportParser } from "./types";
import { exportDate, exportText, parseJsonText, walkJson } from "./walk";

const POST = /tiktokv?\.com\/(?:share\/|@[^/]*\/)?(video|photo)\/(\d+)/i;

function listKindFor(keys: ReadonlyArray<string>): ListKind | null {
  const path = keys.join("/").toLowerCase();
  if (path.includes("favorite video")) return "saved";
  if (path.includes("like list")) return "liked";
  return null;
}

export const tiktokParser: ExportParser = {
  id: "tiktok",
  label: "TikTok",
  matches: (path) => /(^|\/)user_data(_tiktok)?\.json$/i.test(path),
  parse: (_path, text) => {
    const root = parseJsonText(text);
    if (root === null) {
      return [];
    }
    const out: Array<ExportEntry> = [];
    walkJson(root, (node, keys) => {
      const link = exportText(node.Link ?? node.link);
      if (!link) return;
      const [, kind, id] = POST.exec(link) ?? [];
      const listKind = listKindFor(keys);
      if (!kind || !id || !listKind) return;
      out.push({
        url: `https://www.tiktok.com/@/${kind.toLowerCase()}/${id}`,
        listKind,
        savedAt: exportDate(node.Date ?? node.date),
      });
    });
    return out;
  },
};
