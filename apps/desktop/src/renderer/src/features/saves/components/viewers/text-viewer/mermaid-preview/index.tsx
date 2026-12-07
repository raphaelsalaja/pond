import { $isCodeNode, CodeNode } from "@lexical/code";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { $getRoot, $isElementNode, setDOMUnmanaged } from "lexical";
import type { LexicalNode } from "lexical";
import { useEffect } from "react";
import styles from "./styles.module.css";

let diagram = 0;

/** Draws a Note's Mermaid diagrams and LaTeX math blocks under their source. */
export function MermaidPreview() {
  const [editor] = useLexicalComposerContext();

  useEffect(() => {
    const hosts = new Map<string, HTMLElement>();

    const sync = () => {
      const seen = new Set<string>();
      const pending: Array<{
        key: string;
        source: string;
        language: "mermaid" | "math";
      }> = [];
      editor.getEditorState().read(() => {
        const visit = (node: LexicalNode) => {
          const language = $isCodeNode(node) ? node.getLanguage() : null;
          if (language === "mermaid" || language === "math") {
            pending.push({
              key: node.getKey(),
              source: node.getTextContent(),
              language,
            });
          }
          if ($isElementNode(node)) {
            for (const child of node.getChildren()) visit(child);
          }
        };
        visit($getRoot());
      });
      for (const item of pending) {
        seen.add(item.key);
        const block = editor.getElementByKey(item.key);
        if (!block) continue;
        let host = hosts.get(item.key);
        if (!host) {
          host = document.createElement("div");
          host.className =
            (item.language === "math" ? styles.math : styles.diagram) ?? "";
          host.dataset.scrollFade = "horizontal";
          host.contentEditable = "false";
          /**
           * Lexical's mutation observer evicts DOM it doesn't own from the
           * editor root unless it's marked unmanaged.
           */
          setDOMUnmanaged(host);
          block.insertAdjacentElement("afterend", host);
          hosts.set(item.key, host);
        }
        if (item.language === "math") void renderMath(host, item.source);
        else void renderDiagram(host, item.source);
      }
      for (const [key, host] of hosts) {
        if (seen.has(key)) continue;
        host.remove();
        hosts.delete(key);
      }
    };

    sync();
    return editor.registerMutationListener(CodeNode, sync);
  }, [editor]);

  return null;
}

async function renderDiagram(host: HTMLElement, source: string): Promise<void> {
  if (host.dataset.source === source) return;
  host.dataset.source = source;
  try {
    const mermaid = (await import("mermaid")).default;
    /**
     * Without suppressErrorRendering, Mermaid draws its "Syntax error"
     * diagram into a div on document.body and never removes it, so each
     * edit of a broken diagram stacks another one under the app (#808).
     */
    mermaid.initialize({
      startOnLoad: false,
      theme: "neutral",
      suppressErrorRendering: true,
    });
    diagram += 1;
    const { svg } = await mermaid.render(`note-diagram-${diagram}`, source);
    if (host.dataset.source !== source) return;
    host.innerHTML = svg;
  } catch {
    if (host.dataset.source !== source) return;
    host.textContent = "Could not render diagram.";
  }
}

async function renderMath(host: HTMLElement, source: string): Promise<void> {
  if (host.dataset.source === source) return;
  host.dataset.source = source;
  const [{ default: katex }] = await Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ]);
  if (host.dataset.source !== source) return;
  katex.render(source, host, {
    displayMode: true,
    throwOnError: false,
    output: "html",
  });
}
