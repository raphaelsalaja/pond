import { $isCodeNode } from "@lexical/code";
import { $isHorizontalRuleNode } from "@lexical/extension";
import { $isListItemNode, $isListNode } from "@lexical/list";
import type { ListItemNode } from "@lexical/list";
import { $isHeadingNode, $isQuoteNode } from "@lexical/rich-text";
import { $isTableNode } from "@lexical/table";
import {
  $createNodeSelection,
  $getNodeByKey,
  $getRoot,
  $getSelection,
  $isElementNode,
  $isNodeSelection,
  $isParagraphNode,
  $isRootNode,
  $setSelection,
} from "lexical";
import type { LexicalNode } from "lexical";
import { $isCalloutNode } from "../callout";
import { $isCollapsibleContainerNode } from "../collapsible";
import { $isImageNode } from "../image-node";
import { $isSaveEmbedNode } from "../save-embed";
import { $isYouTubeNode } from "../youtube-node";

function $isAtomicBlock(node: LexicalNode): boolean {
  return $isCalloutNode(node) || $isCollapsibleContainerNode(node);
}

export function $isNestedListWrapper(
  node: LexicalNode | null | undefined,
): node is ListItemNode {
  if (!node || !$isListItemNode(node)) return false;
  const children = node.getChildren();
  return children.length === 1 && $isListNode(children[0]);
}

/** The visible list item whose nested-list wrapper contains `item`'s list. */
export function $semanticListParent(item: ListItemNode): ListItemNode | null {
  const list = item.getParent();
  if (!$isListNode(list)) return null;
  const wrapper = list.getParent();
  if (!$isListItemNode(wrapper) || !$isNestedListWrapper(wrapper)) {
    return null;
  }
  let candidate = wrapper.getPreviousSibling();
  while ($isListItemNode(candidate) && $isNestedListWrapper(candidate)) {
    candidate = candidate.getPreviousSibling();
  }
  return $isListItemNode(candidate) ? candidate : null;
}

function $isBlockNode(node: LexicalNode): boolean {
  return (
    $isParagraphNode(node) ||
    $isHeadingNode(node) ||
    $isQuoteNode(node) ||
    $isCodeNode(node) ||
    ($isListItemNode(node) && !$isNestedListWrapper(node)) ||
    $isHorizontalRuleNode(node) ||
    $isTableNode(node) ||
    $isImageNode(node) ||
    $isYouTubeNode(node) ||
    $isSaveEmbedNode(node) ||
    $isAtomicBlock(node)
  );
}

/**
 * Resolves the owned selection unit for a node. Rich containers are atomic in
 * v1, while Lexical's structural nested-list wrappers never become selectable
 * blocks themselves.
 */
export function $canonicalBlockOf(
  node: LexicalNode | null | undefined,
): LexicalNode | null {
  let current = node ?? null;
  let candidate: LexicalNode | null = null;
  while (current && !$isRootNode(current)) {
    if ($isAtomicBlock(current) || $isTableNode(current)) return current;
    if ($isListItemNode(current) && !$isNestedListWrapper(current)) {
      candidate = current;
    } else if (!candidate && $isBlockNode(current)) {
      candidate = current;
    }
    current = current.getParent();
  }
  return candidate;
}

/** Canonical blocks in document order. Structural nested-list wrappers and rich-container interiors never become separate units. */
export function $canonicalBlockKeys(): Array<string> {
  const keys: Array<string> = [];
  const walk = (node: LexicalNode) => {
    if ($isBlockNode(node)) {
      keys.push(node.getKey());
      return;
    }
    if (!$isElementNode(node)) return;
    for (const child of node.getChildren()) walk(child);
  };
  walk($getRoot());
  return keys;
}

function $orderCanonicalBlockKeys(keys: Iterable<string>): Array<string> {
  const wanted = new Set(keys);
  return $canonicalBlockKeys().filter((key) => wanted.has(key));
}

export function $selectCanonicalBlockKeys(keys: Iterable<string>): boolean {
  const ordered = $orderCanonicalBlockKeys(keys);
  if (ordered.length === 0) {
    $setSelection(null);
    return false;
  }
  const selection = $createNodeSelection();
  for (const key of ordered) selection.add(key);
  $setSelection(selection);
  return true;
}

export function $selectedCanonicalBlockKeys(): Array<string> {
  const selection = $getSelection();
  if (!$isNodeSelection(selection)) return [];
  const keys = selection
    .getNodes()
    .map((node) => {
      const canonical = $canonicalBlockOf(node);
      return canonical === node ? node.getKey() : null;
    })
    .filter((key): key is string => typeof key === "string");
  return $orderCanonicalBlockKeys(keys);
}

/**
 * The blocks a fragment owns, in document order: each key once, and none
 * whose ancestor is also selected. A list item's ancestors include the item
 * its nested list hangs from, so a selected parent carries its descendants.
 * Copying and extracting share this, so a move removes what it copied.
 */
export function $fragmentRoots(keys: Iterable<string>): Array<LexicalNode> {
  const nodes: Array<LexicalNode> = [];
  for (const key of new Set(keys)) {
    const node = $getNodeByKey(key);
    if (node) nodes.push(node);
  }
  nodes.sort((a, b) => (a === b ? 0 : a.isBefore(b) ? -1 : 1));
  const selected = new Set(nodes.map((node) => node.getKey()));
  return nodes.filter((node) => {
    for (let parent = node.getParent(); parent; parent = parent.getParent()) {
      if (selected.has(parent.getKey())) return false;
    }
    if (!$isListItemNode(node)) return true;
    for (
      let parent = $semanticListParent(node);
      parent;
      parent = $semanticListParent(parent)
    ) {
      if (selected.has(parent.getKey())) return false;
    }
    return true;
  });
}
