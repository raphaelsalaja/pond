import { $isListItemNode, $isListNode } from "@lexical/list";
import type {
  ListItemNode,
  SerializedListItemNode,
  SerializedListNode,
} from "@lexical/list";
import { $getNodeByKey, $getRoot, $isElementNode } from "lexical";
import type {
  LexicalEditor,
  LexicalNode,
  SerializedEditorState,
  SerializedLexicalNode,
} from "lexical";
import { markdownFromEditor } from "../markdown";
import { createNoteSerializationEditor } from "../note-extension";
import { $isNestedListWrapper } from "./blocks";

type ListCopyTree = {
  node: ListItemNode;
  children: Array<ListCopyTree>;
};

type FragmentUnit =
  | { kind: "list"; item: ListCopyTree }
  | { kind: "node"; node: LexicalNode };

function serializeNode(node: LexicalNode): SerializedLexicalNode {
  if ($isElementNode(node)) {
    const json = node.exportJSON();
    json.children = node.getChildren().map(serializeNode);
    return json;
  }
  return node.exportJSON();
}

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

/** The list item whose nested-list wrapper contains `item`'s list. */
function $semanticListParent(item: ListItemNode): ListItemNode | null {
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
function $serializeBlockFragment(
  keys: Iterable<string>,
): Array<SerializedLexicalNode> {
  const seen = new Set<string>();
  const nodes: Array<LexicalNode> = [];
  for (const key of keys) {
    if (seen.has(key)) continue;
    seen.add(key);
    const node = $getNodeByKey(key);
    if (node) nodes.push(node);
  }
  nodes.sort((a, b) => (a === b ? 0 : a.isBefore(b) ? -1 : 1));
  if (nodes.length === 0) return [];

  const parentByKey = new Map<string, ListItemNode>();
  const childrenByParent = new Map<string, Array<ListItemNode>>();
  for (const item of $listItems()) {
    const parent = $semanticListParent(item);
    if (!parent) continue;
    parentByKey.set(item.getKey(), parent);
    const siblings = childrenByParent.get(parent.getKey()) ?? [];
    siblings.push(item);
    childrenByParent.set(parent.getKey(), siblings);
  }

  const selectedKeys = new Set(nodes.map((node) => node.getKey()));
  const roots = nodes.filter((node) => {
    for (let parent = node.getParent(); parent; parent = parent.getParent()) {
      if (selectedKeys.has(parent.getKey())) return false;
    }
    if ($isListItemNode(node)) {
      let parent = parentByKey.get(node.getKey()) ?? null;
      while (parent) {
        if (selectedKeys.has(parent.getKey())) return false;
        parent = parentByKey.get(parent.getKey()) ?? null;
      }
    }
    return true;
  });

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

/** Converts blocks in `editor` to Markdown without mutating the note or its selection. */
export function markdownFragmentFromBlocks(
  editor: LexicalEditor,
  keys: Iterable<string>,
): string {
  const children = editor.read(() => $serializeBlockFragment(keys));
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
    return markdownFromEditor(fragmentEditor);
  } finally {
    fragmentEditor.dispose();
  }
}
