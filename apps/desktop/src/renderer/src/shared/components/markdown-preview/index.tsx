import type { Node, PhrasingContent, RootContent } from "mdast";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { gfm } from "micromark-extension-gfm";
import { useMemo } from "react";
import type { ReactNode } from "react";
import styles from "./styles.module.css";

/**
 * Pond's `:::collapse` fences read as plain blocks in a preview, and a
 * callout's `[!NOTE]` marker is dropped so it reads as a quote.
 */
function withoutPondFences(markdown: string): string {
  return markdown
    .split("\n")
    .filter(
      (line) =>
        !/^:::(?:collapse(?: closed)?)?\s*$/.test(line) &&
        !/^>[ \t]*\[!(?:note|tip|important|warning|caution)\][ \t]*$/i.test(
          line,
        ),
    )
    .join("\n");
}

function parseMarkdownBlocks(
  markdown: string,
  maxBlocks: number,
): Array<RootContent> {
  const tree = fromMarkdown(withoutPondFences(markdown), {
    extensions: [gfm()],
    mdastExtensions: [gfmFromMarkdown()],
  });
  return tree.children
    .filter((node) => node.type !== "definition" && node.type !== "html")
    .slice(0, maxBlocks);
}

/** Where a node starts in the source, which is unique among its siblings. */
function keyOf(node: Node): string {
  const start = node.position?.start;
  return start ? `${start.line}:${start.column}` : node.type;
}

function phrasing(nodes: ReadonlyArray<PhrasingContent>): ReactNode {
  return nodes.map((node) => <Phrase key={keyOf(node)} node={node} />);
}

function Phrase({ node }: { node: PhrasingContent }): ReactNode {
  switch (node.type) {
    case "text":
      return node.value.replaceAll(/\+\+([^+]+)\+\+/g, "$1");
    case "strong":
      return <strong>{phrasing(node.children)}</strong>;
    case "emphasis":
      return <em>{phrasing(node.children)}</em>;
    case "delete":
      return <s>{phrasing(node.children)}</s>;
    case "inlineCode":
      return <code className={styles["inline-code"]}>{node.value}</code>;
    case "link":
    case "linkReference":
      return <span className={styles.link}>{phrasing(node.children)}</span>;
    case "image":
    case "imageReference":
      return node.alt ? <span className={styles.muted}>{node.alt}</span> : null;
    case "break":
      return <br />;
    case "html":
      return null;
    default:
      return null;
  }
}

function Block({ node }: { node: RootContent }): ReactNode {
  switch (node.type) {
    case "heading":
      return (
        <p className={styles.heading} data-depth={node.depth}>
          {phrasing(node.children)}
        </p>
      );
    case "paragraph":
      return <p className={styles.p}>{phrasing(node.children)}</p>;
    case "blockquote":
      return (
        <blockquote className={styles.quote}>
          {node.children.map((child) => (
            <Block key={keyOf(child)} node={child} />
          ))}
        </blockquote>
      );
    case "list": {
      const items = node.children.map((item) => (
        <li
          key={keyOf(item)}
          className={styles.li}
          data-task={
            item.checked === true
              ? "checked"
              : item.checked === false
                ? "unchecked"
                : undefined
          }
        >
          {item.children.map((child) =>
            child.type === "paragraph" ? (
              <span key={keyOf(child)}>{phrasing(child.children)}</span>
            ) : (
              <Block key={keyOf(child)} node={child} />
            ),
          )}
        </li>
      ));
      return node.ordered ? (
        <ol className={styles.list} start={node.start ?? undefined}>
          {items}
        </ol>
      ) : (
        <ul className={styles.list}>{items}</ul>
      );
    }
    case "code":
      return <pre className={styles.code}>{node.value}</pre>;
    case "thematicBreak":
      return <hr className={styles.hr} />;
    case "table":
      return (
        <table className={styles.table}>
          <tbody>
            {node.children.map((row, rowIndex) => (
              <tr key={keyOf(row)}>
                {row.children.map((cell) =>
                  rowIndex === 0 ? (
                    <th key={keyOf(cell)}>{phrasing(cell.children)}</th>
                  ) : (
                    <td key={keyOf(cell)}>{phrasing(cell.children)}</td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      );
    default:
      return null;
  }
}

/**
 * Markdown drawn as a quiet document for cards and previews: headings,
 * emphasis, lists and checkboxes, quotes, code and tables, without links
 * that navigate or anything that loads.
 */
export function MarkdownPreview({
  markdown,
  maxBlocks = 24,
  className,
}: {
  markdown: string;
  maxBlocks?: number;
  className?: string;
}) {
  const blocks = useMemo(
    () => parseMarkdownBlocks(markdown, maxBlocks),
    [markdown, maxBlocks],
  );
  return (
    <div className={className ? `${styles.root} ${className}` : styles.root}>
      {blocks.map((node) => (
        <Block key={keyOf(node)} node={node} />
      ))}
    </div>
  );
}
