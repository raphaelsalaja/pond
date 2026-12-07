/** The Asset a Note keeps its Markdown in, inside the Save's folder. */
export const NOTE_FILE = "note.md";
export const NOTE_MIME_TYPE = "text/markdown";

const MARKDOWN_PATH = /\.(?:md|markdown)$/i;

export function isMarkdownPath(path: string): boolean {
  return MARKDOWN_PATH.test(path);
}

/**
 * A Note's file as Pond edits it. The editor works on `body`; the YAML
 * frontmatter and a leading `# Title` that repeats the Save's title stay in
 * the file untouched.
 */
export interface NoteDocument {
  frontmatter: string;
  heading: boolean;
  body: string;
}

const HEADING = /^\s*#[ \t]+(.+?)[ \t]*#*[ \t]*(?:\r?\n|$)/;

/** The block and the blank lines after it, so the body keeps its distance from it. */
const FRONTMATTER =
  /^---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)(?:[ \t]*\r?\n)*/;

/** The first `# Heading` of a Markdown document, so a document's title can come from it. */
export function markdownTitle(source: string): string | null {
  const text = source.replace(/^\uFEFF/, "");
  const rest = text.slice(FRONTMATTER.exec(text)?.[0].length ?? 0);
  const title = HEADING.exec(rest)?.[1];
  return title?.trim() || null;
}

export function splitNoteDocument(
  source: string,
  title: string | null,
): NoteDocument {
  const text = source.replace(/^\uFEFF/, "");
  const frontmatter = FRONTMATTER.exec(text)?.[0] ?? "";
  const rest = text.slice(frontmatter.length);
  const wanted = title?.trim();
  const first = HEADING.exec(rest);
  if (wanted && first && first[1]?.trim() === wanted) {
    return {
      frontmatter,
      heading: true,
      body: rest
        .slice(first[0].length)
        .replace(/^\s*\n/, "")
        .trim(),
    };
  }
  return { frontmatter, heading: false, body: rest.trim() };
}

export function joinNoteDocument(
  document: NoteDocument,
  title: string | null,
): string {
  const heading =
    document.heading && title?.trim() ? `# ${title.trim()}\n\n` : "";
  const frontmatter =
    document.frontmatter && !document.frontmatter.endsWith("\n")
      ? `${document.frontmatter}\n`
      : document.frontmatter;
  const body = document.body.trim();
  const content = `${heading}${body}`.trim();
  return content ? `${frontmatter}${content}\n` : frontmatter;
}
