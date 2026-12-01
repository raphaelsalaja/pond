const NAMED_ENTITIES = new Map([
  ["amp", "&"],
  ["lt", "<"],
  ["gt", ">"],
  ["quot", '"'],
  ["apos", "'"],
  ["nbsp", " "],
]);

/** HTML entity references decoded to text; unknown named entities stay as written. */
export function decodeEntities(text: string): string {
  return text.replaceAll(
    /&(#x[0-9a-f]+|#\d+|[a-z]+);/gi,
    (whole, code: string) => {
      if (code[0] === "#") {
        const point =
          code[1] === "x" || code[1] === "X"
            ? Number.parseInt(code.slice(2), 16)
            : Number.parseInt(code.slice(1), 10);
        return Number.isFinite(point) ? String.fromCodePoint(point) : whole;
      }
      return NAMED_ENTITIES.get(code.toLowerCase()) ?? whole;
    },
  );
}

/** HTML of flat blocks (paragraphs, headings, lists) as readable paragraphs: block tags map straight to line breaks. */
export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replaceAll(/<(script|style|figure|svg)[\s\S]*?<\/\1>/gi, "")
      .replaceAll(/<br\s*\/?>/gi, "\n")
      .replaceAll(/<li[^>]*>/gi, "\n- ")
      .replaceAll(/<\/(p|h[1-6]|blockquote|li|ul|ol|pre|div)>/gi, "\n\n")
      .replaceAll(/<[^>]+>/g, ""),
  )
    .replaceAll(/[ \t]+\n/g, "\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
