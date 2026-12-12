import { $isListItemNode } from "@lexical/list";
import {
  $createNodeSelection,
  $isDecoratorNode,
  $isElementNode,
  $parseSerializedNode,
  $setSelection,
} from "lexical";
import type { LexicalNode } from "lexical";
import { $fragmentRoots, $isNestedListWrapper } from "./blocks";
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

export function $duplicateBlocks(keys: Iterable<string>): number {
  const runs: Array<Array<DuplicateUnit>> = [];
  for (const node of $fragmentRoots(keys)) {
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
