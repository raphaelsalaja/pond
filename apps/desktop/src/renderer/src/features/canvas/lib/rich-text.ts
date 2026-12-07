const ALLOWED = new Set([
  "b",
  "strong",
  "i",
  "em",
  "u",
  "br",
  "ul",
  "ol",
  "li",
  "p",
]);

function plainOf(value: string): string {
  return value
    .replaceAll(/<br\s*\/?>/gi, "\n")
    .replaceAll(/<\/(p|li)>/gi, "\n")
    .replaceAll(/<[^>]+>/g, "")
    .replaceAll("&nbsp;", " ")
    .replaceAll("&amp;", "&")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}

/** Keeps bold, italic, underline, and lists. Anything else comes back as plain text. */
export function richNote(value: string): string {
  const normalized = value
    .replaceAll(/<(script|style)[^>]*>[\s\S]*?<\/\1>/gi, "")
    .replaceAll(/<div>/gi, "<br>")
    .replaceAll(/<\/div>/gi, "")
    .replace(/^(<br\s*\/?>)+/i, "");
  const clean = normalized.replaceAll(
    /<\/?([a-z0-9]+)(?:\s[^>]*)?\/?>/gi,
    (tag, name: string) => {
      const lower = name.toLowerCase();
      if (!ALLOWED.has(lower)) return "";
      if (lower === "br") return "<br>";
      return tag.startsWith("</") ? `</${lower}>` : `<${lower}>`;
    },
  );
  if (!/<(b|strong|i|em|u|ul|ol|li|p)\b/i.test(clean)) return plainOf(clean);
  return clean;
}

export function isRichNote(value: string): boolean {
  return /<(b|strong|i|em|u|ul|ol|li|p)\b/i.test(value);
}

function decoded(value: string): string {
  return value
    .replaceAll("&nbsp;", " ")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
}

/** A sticky note's text as Markdown, the way a Note keeps it: bold, italic, underline, and lists carry over. */
export function noteMarkdown(value: string): string {
  const rich = richNote(value);
  if (!isRichNote(rich)) return decoded(rich).trim();
  const lists: Array<{ ordered: boolean; count: number }> = [];
  const markdown = rich.replaceAll(
    /<(\/?)([a-z]+)>/g,
    (_tag, closing: string, name: string) => {
      const open = !closing;
      switch (name) {
        case "b":
        case "strong":
          return "**";
        case "i":
        case "em":
          return "*";
        case "u":
          return "++";
        case "br":
          return "\n";
        case "p":
          return open ? "" : "\n\n";
        case "ul":
        case "ol":
          if (open) lists.push({ ordered: name === "ol", count: 0 });
          else lists.pop();
          return "\n";
        case "li": {
          const list = lists.at(-1);
          if (!open || !list) return open ? "" : "\n";
          list.count += 1;
          const indent = "  ".repeat(lists.length - 1);
          return `${indent}${list.ordered ? `${list.count}.` : "-"} `;
        }
        default:
          return "";
      }
    },
  );
  return decoded(markdown)
    .split("\n")
    .map((line) => line.trimEnd())
    .join("\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
