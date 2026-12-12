import { $isListItemNode, $isListNode } from "@lexical/list";
import type {
  ListItemNode,
  SerializedListItemNode,
  SerializedListNode,
} from "@lexical/list";
import { $getRoot, $isElementNode } from "lexical";
import type {
  LexicalEditor,
  LexicalNode,
  SerializedEditorState,
  SerializedLexicalNode,
} from "lexical";
import { markdownFromEditor } from "../markdown";
import { createNoteSerializationEditor } from "../note-extension";
import {
  $fragmentRoots,
  $isNestedListWrapper,
  $semanticListParent,
} from "./blocks";
import { serializeNode } from "./serialize";

type ListCopyTree = {
  node: ListItemNode;
  children: Array<ListCopyTree>;
};

type FragmentUnit =
  | { kind: "list"; item: ListCopyTree }
  | { kind: "node"; node: LexicalNode };

function $listItems(): Array<ListItemNode> {
  const items: Array<ListItemNode> = [];
  const walk = (node: LexicalNode) => {
    if ($isListItemNode(node) && !$isNestedListWrapper(node)) {
      items.push(node);
    }
    if (!$isElementNode(node)) return;
    for (const child of node.getChildren()) walk(child);
  };
  walk($getRoot());
  return items;
}

function parentGroupKey(item: ListCopyTree): string {
  return item.node.getParent()?.getKey() ?? "";
}

function groupListItems(
  items: Array<ListCopyTree>,
): Array<Array<ListCopyTree>> {
  const groups: Array<Array<ListCopyTree>> = [];
  let previousKey: string | null = null;
  for (const item of items) {
    const key = parentGroupKey(item);
    const group = groups.at(-1);
    if (group && previousKey === key) {
      group.push(item);
    } else {
      groups.push([item]);
    }
    previousKey = key;
  }
  return groups;
}

function serializeListGroup(
  items: Array<ListCopyTree>,
  depth: number,
): SerializedListNode | null {
  const first = items[0];
  const parent = first?.node.getParent();
  if (!first || !$isListNode(parent)) return null;
  const json = parent.exportJSON();
  json.children = [];
  json.indent = 0;
  for (const item of items) {
    json.children.push(...serializeListItemTree(item, depth));
  }
  return json;
}

function serializeListItemTree(
  tree: ListCopyTree,
  depth: number,
): Array<SerializedListItemNode> {
  const itemJSON = tree.node.exportJSON();
  itemJSON.children = tree.node.getChildren().map(serializeNode);
  itemJSON.indent = depth;
  const out: Array<SerializedListItemNode> = [itemJSON];
  for (const group of groupListItems(tree.children)) {
    const nested = serializeListGroup(group, depth + 1);
    if (!nested) continue;
    const list = group[0]?.node.getParent();
    const wrapper = list?.getParent();
    const wrapperJSON = $isListItemNode(wrapper)
      ? wrapper.exportJSON()
      : tree.node.exportJSON();
    wrapperJSON.children = [nested];
    wrapperJSON.indent = depth;
    wrapperJSON.checked = undefined;
    out.push(wrapperJSON);
  }
  return out;
}

function serializeUnits(
  units: Array<FragmentUnit>,
): Array<SerializedLexicalNode> {
  const out: Array<SerializedLexicalNode> = [];
  let pending: Array<ListCopyTree> = [];
  let pendingKey = "";
  const flush = () => {
    const list = serializeListGroup(pending, 0);
    if (list) out.push(list);
    pending = [];
  };
  for (const unit of units) {
    if (unit.kind !== "list") {
      flush();
      out.push(serializeNode(unit.node));
      continue;
    }
    const key = parentGroupKey(unit.item);
    if (pending.length > 0 && key === pendingKey) {
      pending.push(unit.item);
    } else {
      flush();
      pending = [unit.item];
      pendingKey = key;
    }
  }
  flush();
  return out;
}

/**
 * Serializes selected block keys into a detached, structurally valid fragment.
 * List items are trees rather than isolated lines: a copied parent carries its
 * nested descendants, while an independently copied nested item is outdented
 * into a valid top-level list. Must be called inside an editor read or update.
 */
export function $serializeBlockFragment(
  keys: Iterable<string>,
): Array<SerializedLexicalNode> {
  const roots = $fragmentRoots(keys);
  if (roots.length === 0) return [];

  const childrenByParent = new Map<string, Array<ListItemNode>>();
  for (const item of $listItems()) {
    const parent = $semanticListParent(item);
    if (!parent) continue;
    const siblings = childrenByParent.get(parent.getKey()) ?? [];
    siblings.push(item);
    childrenByParent.set(parent.getKey(), siblings);
  }

  function treeFor(item: ListItemNode): ListCopyTree {
    return {
      node: item,
      children: (childrenByParent.get(item.getKey()) ?? []).map(treeFor),
    };
  }

  const units: Array<FragmentUnit> = roots.map((node) => {
    if ($isListItemNode(node) && !$isNestedListWrapper(node)) {
      return { kind: "list", item: treeFor(node) };
    }
    return { kind: "node", node };
  });
  return serializeUnits(units);
}

/**
 * Converts a detached fragment to Markdown in an editor of its own.
 * `$prepare` may change the fragment's copy first; the note never sees it.
 */
export function markdownFromFragment(
  children: Array<SerializedLexicalNode>,
  $prepare?: () => void,
): string {
  if (children.length === 0) return "";
  const fragmentEditor = createNoteSerializationEditor();
  const serialized: SerializedEditorState = {
    root: {
      children,
      direction: null,
      format: "",
      indent: 0,
      type: "root",
      version: 1,
    },
  };
  try {
    fragmentEditor.setEditorState(fragmentEditor.parseEditorState(serialized));
    if ($prepare) fragmentEditor.update($prepare, { discrete: true });
    return markdownFromEditor(fragmentEditor);
  } finally {
    fragmentEditor.dispose();
  }
}

/** Converts blocks in `editor` to Markdown without mutating the note or its selection. */
export function markdownFragmentFromBlocks(
  editor: LexicalEditor,
  keys: Iterable<string>,
): string {
  return markdownFromFragment(editor.read(() => $serializeBlockFragment(keys)));
}
