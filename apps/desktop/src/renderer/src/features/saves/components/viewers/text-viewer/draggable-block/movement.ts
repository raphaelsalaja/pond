import { $getListDepth, $isListItemNode, $isListNode } from "@lexical/list";
import type { ListItemNode, ListNode } from "@lexical/list";
import { $getNodeByKey } from "lexical";
import type { LexicalNode } from "lexical";
import { $isNestedListWrapper } from "../block-selection/blocks";

type Direction = -1 | 1;

function $ownedNestedWrappers(item: ListItemNode): Array<ListItemNode> {
  const wrappers: Array<ListItemNode> = [];
  let next = item.getNextSibling();
  while ($isNestedListWrapper(next)) {
    wrappers.push(next);
    next = next.getNextSibling();
  }
  return wrappers;
}

export function $listItemUnit(item: ListItemNode): Array<ListItemNode> {
  return [item, ...$ownedNestedWrappers(item)];
}

export function $moveNeighbor(
  block: LexicalNode,
  direction: Direction,
): LexicalNode | null {
  let neighbor =
    direction < 0 ? block.getPreviousSibling() : block.getNextSibling();
  while ($isNestedListWrapper(neighbor)) {
    neighbor =
      direction < 0 ? neighbor.getPreviousSibling() : neighbor.getNextSibling();
  }
  return neighbor;
}

function $listDepth(item: ListItemNode): number {
  const parent = item.getParent();
  return $isListNode(parent) ? $getListDepth(parent) : 0;
}

function $targetInsideDraggedUnit(
  dragged: ListItemNode,
  target: ListItemNode,
): boolean {
  return $listItemUnit(dragged).some((node) => node.isParentOf(target));
}

export function $canMoveBlock(
  dragged: LexicalNode,
  target: LexicalNode,
): boolean {
  if (dragged === target) return false;
  if ($isNestedListWrapper(dragged) || $isNestedListWrapper(target)) {
    return false;
  }
  if (dragged.getParent() === target.getParent()) return true;
  if (!($isListItemNode(dragged) && $isListItemNode(target))) return false;
  if ($targetInsideDraggedUnit(dragged, target)) return false;
  return $listDepth(dragged) === $listDepth(target);
}

export function $pruneEmptyListStructure(list: ListNode): void {
  let current: ListNode | null = list;
  while (current.isEmpty()) {
    const wrapper: LexicalNode | null = current.getParent();
    if (!$isListItemNode(wrapper)) {
      current.remove();
      return;
    }
    const outer: LexicalNode | null = wrapper.getParent();
    const structural = $isNestedListWrapper(wrapper);
    current.remove();
    if (!structural || !wrapper.isEmpty() || !$isListNode(outer)) return;
    wrapper.remove();
    current = outer;
  }
}

function $moveListItemUnit(
  dragged: ListItemNode,
  target: ListItemNode,
  after: boolean,
): void {
  const source = dragged.getParent();
  const sourceKey = $isListNode(source) ? source.getKey() : null;
  const draggedUnit = $listItemUnit(dragged);
  const targetUnit = $listItemUnit(target);
  const anchor = after ? targetUnit.at(-1) : target;
  if (!anchor) return;
  if (after) anchor.insertAfter(dragged);
  else anchor.insertBefore(dragged);
  let previous = dragged;
  for (const wrapper of draggedUnit.slice(1)) {
    previous.insertAfter(wrapper);
    previous = wrapper;
  }
  const latestSource = sourceKey ? $getNodeByKey(sourceKey) : null;
  if ($isListNode(latestSource)) $pruneEmptyListStructure(latestSource);
}

export function $moveBlock(
  dragged: LexicalNode,
  target: LexicalNode,
  after: boolean,
): boolean {
  if (!$canMoveBlock(dragged, target)) return false;
  if ($isListItemNode(dragged) && $isListItemNode(target)) {
    $moveListItemUnit(dragged, target, after);
    return true;
  }
  if (after) target.insertAfter(dragged);
  else target.insertBefore(dragged);
  return true;
}

export function $moveBy(block: LexicalNode, direction: Direction): boolean {
  const neighbor = $moveNeighbor(block, direction);
  if (!neighbor) return false;
  return $moveBlock(block, neighbor, direction > 0);
}

export function $visibleSiblingPosition(block: LexicalNode) {
  const siblings = block.getParent()?.getChildren() ?? [];
  const visible = siblings.filter((sibling) => !$isNestedListWrapper(sibling));
  return {
    index: visible.findIndex((sibling) => sibling.getKey() === block.getKey()),
    total: visible.length,
  };
}
