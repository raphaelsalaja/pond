import { load } from "cheerio";

const BLOCKS = "p, h1, h2, h3, h4, h5, h6, blockquote, li, ul, ol, pre, div";

/** HTML of flat blocks (paragraphs, headings, lists) as readable paragraphs: block tags map straight to line breaks. */
export function htmlToText(html: string): string {
  const $ = load(html, null, false);
  $("script, style, figure, svg").remove();
  $("br").replaceWith("\n");
  $("li").prepend("\n- ");
  $(BLOCKS).append("\n\n");
  return $.root()
    .text()
    .replaceAll(/[ \t]+\n/g, "\n")
    .replaceAll(/\n{3,}/g, "\n\n")
    .trim();
}
