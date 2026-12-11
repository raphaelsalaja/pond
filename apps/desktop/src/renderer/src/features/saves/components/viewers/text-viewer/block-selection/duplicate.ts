import { $isListItemNode } from "@lexical/list";
import type { ListItemNode } from "@lexical/list";
import {
  $createNodeSelection,
  $getNodeByKey,
  $isDecoratorNode,
  $isElementNode,
  $parseSerializedNode,
  $setSelection,
} from "lexical";
import type { LexicalNode } from "lexical";
import { $isNestedListWrapper, $semanticListParent } from "./blocks";
import { serializeNode } from "./serialize";

type DuplicateUnit = {
  node: LexicalNode;
  siblings: Array<LexicalNode>;
};

function $copyDeep(node: LexicalNode): LexicalNode {
  return $parseSerializedNode(serializeNode(node));
}

function $unitFor(node: LexicalNode): DuplicateUnit | null {
  if (
    !($isElementNode(node) || $isDecoratorNode(node)) ||
    $isNestedListWrapper(node)
  ) {
    return null;
  }
  const siblings = [node];
  if ($isListItemNode(node)) {
    let next = node.getNextSibling();
    while ($isNestedListWrapper(next)) {
      siblings.push(next);
      next = next.getNextSibling();
    }
  }
  return { node, siblings };
}

function $hasSelectedListAncestor(
  item: ListItemNode,
  selected: ReadonlySet<string>,
): boolean {
  let parent = $semanticListParent(item);
  while (parent) {
    if (selected.has(parent.getKey())) return true;
    parent = $semanticListParent(parent);
  }
  return false;
}

function $duplicationRoots(keys: Iterable<string>): Array<LexicalNode> {
  const seen = new Set<string>();
  const nodes: Array<LexicalNode> = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const node = $getNodeByKey(key);
    if (node) nodes.push(node);
  }
  nodes.sort((a, b) => (a === b ? 0 : a.isBefore(b) ? -1 : 1));
  const selected = new Set(nodes.map((node) => node.getKey()));
  return nodes.filter((node) => {
    for (let parent = node.getParent(); parent; parent = parent.getParent()) {
      if (selected.has(parent.getKey())) return false;
    }
    return !($isListItemNode(node) && $hasSelectedListAncestor(node, selected));
  });
}

export function $duplicateBlocks(keys: Iterable<string>): number {
  const runs: Array<Array<DuplicateUnit>> = [];
  for (const node of $duplicationRoots(keys)) {
    const unit = $unitFor(node);
    if (!unit) continue;
    const run = runs.at(-1);
    const end = run?.at(-1)?.siblings.at(-1);
    if (run && end?.getNextSibling() === node) {
      run.push(unit);
    } else {
      runs.push([unit]);
    }
  }

  let count = 0;
  const copiedKeys: Array<string> = [];
  for (const run of runs) {
    let anchor = run.at(-1)?.siblings.at(-1);
    if (!anchor) continue;
    for (const unit of run) {
      for (const node of unit.siblings) {
        const copy = $copyDeep(node);
        if (node === unit.node) copiedKeys.push(copy.getKey());
        anchor.insertAfter(copy);
        anchor = copy;
      }
    }
    count += run.length;
  }
  if (copiedKeys.length > 0) {
    const selection = $createNodeSelection();
    for (const key of copiedKeys) selection.add(key);
    $setSelection(selection);
  }
  return count;
}
