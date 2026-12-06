import { $convertToMarkdownString } from "@lexical/mdast";
import type { MdastNode } from "@lexical/mdast";
import {
  $applyNodeReplacement,
  $createParagraphNode,
  ElementNode,
} from "lexical";
import type {
  EditorConfig,
  LexicalNode,
  NodeKey,
  RangeSelection,
  SerializedElementNode,
  Spread,
} from "lexical";
import styles from "./styles.module.css";

/** GitHub's alert kinds, which Markdown writes as `> [!NOTE]`. */
export const CALLOUT_KINDS = [
  "note",
  "tip",
  "important",
  "warning",
  "caution",
] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export function calloutKind(value: string | undefined): CalloutKind {
  const lower = value?.toLowerCase();
  return CALLOUT_KINDS.find((kind) => kind === lower) ?? "note";
}

export type SerializedCalloutNode = Spread<
  { kind: CalloutKind },
  SerializedElementNode
>;

/** A highlighted block, stored in the file as a GitHub alert so other Markdown apps show it too. */
export class CalloutNode extends ElementNode {
  __kind: CalloutKind;

  constructor(kind: CalloutKind = "note", key?: NodeKey) {
    super(key);
    this.__kind = kind;
  }

  static getType(): string {
    return "callout";
  }

  static clone(node: CalloutNode): CalloutNode {
    return new CalloutNode(node.__kind, node.__key);
  }

  static importJSON(serialized: SerializedCalloutNode): CalloutNode {
    return $createCalloutNode(serialized.kind).updateFromJSON(serialized);
  }

  exportJSON(): SerializedCalloutNode {
    return { ...super.exportJSON(), kind: this.__kind };
  }

  createDOM(_config: EditorConfig): HTMLElement {
    const aside = document.createElement("aside");
    aside.className = styles.callout ?? "";
    aside.dataset.kind = this.__kind;
    return aside;
  }

  updateDOM(prev: CalloutNode, dom: HTMLElement): boolean {
    if (prev.__kind !== this.__kind) dom.dataset.kind = this.__kind;
    return false;
  }

  getKind(): CalloutKind {
    return this.__kind;
  }

  canBeEmpty(): false {
    return false;
  }

  /** Backspace at the start turns the callout back into plain paragraphs. */
  collapseAtStart(_selection: RangeSelection): boolean {
    const children = this.getChildren();
    for (const child of children) this.insertBefore(child);
    this.remove();
    children[0]?.selectStart();
    return true;
  }
}

export function $createCalloutNode(kind: CalloutKind = "note"): CalloutNode {
  return $applyNodeReplacement(new CalloutNode(kind));
}

export function $isCalloutNode(
  node: LexicalNode | null | undefined,
): node is CalloutNode {
  return node?.getType() === CalloutNode.getType();
}

export function $createCallout(): CalloutNode {
  return $createCalloutNode("note").append($createParagraphNode());
}

export function $exportCallout(node: LexicalNode): MdastNode | null {
  if (!$isCalloutNode(node)) return null;
  const body = $convertToMarkdownString(node).trim();
  const lines = [`[!${node.getKind().toUpperCase()}]`, ...body.split("\n")];
  return {
    type: "html",
    value: lines.map((line) => (line ? `> ${line}` : ">")).join("\n"),
  };
}
