import type { AssistantSource } from "@shared/assistant";
import {
  Children,
  createContext,
  isValidElement,
  memo,
  useContext,
  useMemo,
} from "react";
import type { ReactNode } from "react";
import { defaultRemarkPlugins, Streamdown } from "streamdown";
import type { AnimateOptions, Components, StreamdownProps } from "streamdown";
import { CodeBlock } from "../../code-block";
import { parseSaveMentionHref, SaveMentionChip } from "../../composer/mention";
import { remarkSaveCitations } from "../remark-save-citations";
import { SaveCitation } from "../save-preview";
import styles from "./styles.module.css";

interface ResponseRenderContext {
  sources: Array<AssistantSource>;
  onOpenSave: (id: string) => void;
}

const ResponseContext = createContext<ResponseRenderContext | null>(null);

function useResponseContext() {
  const value = useContext(ResponseContext);
  if (!value) throw new Error("Response renderers require ResponseContext");
  return value;
}

function textContent(children: ReactNode): string {
  const parts = Children.toArray(children);
  const value = parts.length === 1 ? parts[0] : null;
  return value !== null && value !== undefined && !isValidElement(value)
    ? String(value)
    : "";
}

function ResponseLink({
  href,
  children,
}: {
  href?: string;
  children?: ReactNode;
}) {
  const { sources, onOpenSave } = useResponseContext();
  const mentionId = parseSaveMentionHref(href ?? "");
  if (mentionId) {
    const save = sources.find((item) => item.id === mentionId);
    const title = save?.title || textContent(children) || "Untitled";
    return <SaveMentionChip id={mentionId} title={title} onOpen={onOpenSave} />;
  }
  const reference = /^#save-([1-9]\d*)$/.exec(href ?? "");
  if (reference) {
    const save = sources[Number(reference[1]) - 1];
    return save ? (
      <SaveCitation
        source={save}
        reference={Number(reference[1])}
        compact={children === String(Number(reference[1]))}
        onOpenSave={onOpenSave}
      />
    ) : (
      <span>{children}</span>
    );
  }
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  ) : (
    <span>{children}</span>
  );
}

/** Streamdown's defaults carry Tailwind classes; Pond styles the bare elements instead. */
const responseComponents: Components = {
  ol: "ol",
  ul: "ul",
  li: "li",
  hr: "hr",
  strong: "strong",
  h1: "h1",
  h2: "h2",
  h3: "h3",
  h4: "h4",
  h5: "h5",
  h6: "h6",
  thead: "thead",
  tbody: "tbody",
  tr: "tr",
  th: "th",
  td: "td",
  blockquote: "blockquote",
  code: "code",
  inlineCode: ({ node: _node, ...props }) => <code {...props} />,
  sup: "sup",
  sub: "sub",
  p: "p",
  section: "section",
  img: () => null,
  a: ({ href, children }) => (
    <ResponseLink href={href}>{children}</ResponseLink>
  ),
  pre: ({ node, children }) => {
    const code = node?.children.find(
      (child) => child.type === "element" && child.tagName === "code",
    );
    if (code?.type !== "element") return <pre>{children}</pre>;
    const value = code.children
      .flatMap((child) => (child.type === "text" ? child.value : []))
      .join("");
    const classes = code.properties.className;
    const language = Array.isArray(classes)
      ? String(
          classes.find((name) => String(name).startsWith("language-")) ?? "",
        ).replace(/^language-/, "")
      : "";
    return <CodeBlock.Root code={value} language={language} />;
  },
  table: ({ children }) => (
    <section
      className={styles.table}
      data-scroll-fade="horizontal"
      // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- keyboard users need to scroll wide tables in the side pane
      tabIndex={0}
      aria-label="Response table"
    >
      <table>{children}</table>
    </section>
  ),
};

interface MarkdownParent {
  type: string;
  children?: Array<MarkdownParent>;
}

/** Model HTML is dropped outright; `safeResponseUrl` already gates every link. */
function remarkDropHtml() {
  const prune = (node: MarkdownParent) => {
    if (!node.children) return;
    node.children = node.children.filter((child) => child.type !== "html");
    for (const child of node.children) prune(child);
  };
  return prune;
}

/** Mirrors `--ds-duration-slow`; Streamdown zeroes it for words already on screen. */
const wordReveal: AnimateOptions = {
  duration: 350,
  easing: "var(--ds-easing-decelerate)",
};

export function safeResponseUrl(url: string): string {
  if (/^#save-[1-9]\d*$/.test(url)) return url;
  if (parseSaveMentionHref(url)) return url;
  try {
    const parsed = new URL(url);
    if (
      (parsed.protocol === "https:" || parsed.protocol === "http:") &&
      !parsed.username &&
      !parsed.password
    ) {
      return parsed.href;
    }
  } catch {
    /** An unparseable URL falls through to the blocked empty href. */
  }
  return "";
}

const noSources: Array<AssistantSource> = [];

const rehypePlugins: StreamdownProps["rehypePlugins"] = [];

/** Streamdown parses every block again when a plugin list changes identity, so both lists stay stable as text streams in. */
export const AssistantResponse = memo(function AssistantResponse({
  content,
  sources = noSources,
  streaming = false,
  onOpenSave,
}: {
  content: string;
  sources?: Array<AssistantSource>;
  streaming?: boolean;
  onOpenSave: (id: string) => void;
}) {
  const context = useMemo(
    () => ({ sources, onOpenSave }),
    [sources, onOpenSave],
  );
  const count = sources.length;
  const remarkPlugins = useMemo<StreamdownProps["remarkPlugins"]>(
    () => [
      ...Object.values(defaultRemarkPlugins),
      remarkDropHtml,
      [remarkSaveCitations, { count }],
    ],
    [count],
  );
  return (
    <ResponseContext.Provider value={context}>
      <Streamdown
        className={styles.response}
        mode={streaming ? "streaming" : "static"}
        isAnimating={streaming}
        animated={wordReveal}
        controls={false}
        linkSafety={{ enabled: false }}
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={safeResponseUrl}
        components={responseComponents}
      >
        {content}
      </Streamdown>
    </ResponseContext.Provider>
  );
});
