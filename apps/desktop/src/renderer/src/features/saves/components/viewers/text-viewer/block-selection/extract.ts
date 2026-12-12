import { $isListItemNode, $isListNode } from "@lexical/list";
import { $dfs } from "@lexical/utils";
import type { QueryResult } from "@shared/query-contracts";
import type {
  NoteExtractAsset,
  NoteExtractInput,
} from "@shared/saves-mutation-contracts";
import {
  $createParagraphNode,
  $getRoot,
  $isElementNode,
  $setSelection,
} from "lexical";
import type { LexicalEditor } from "lexical";
import {
  $listItemUnit,
  $pruneEmptyListStructure,
} from "../draggable-block/movement";
import { $createFileNode, $isFileNode } from "../file-node";
import { $createImageNode, $isImageNode } from "../image-node";
import { isNoteFolderPath, noteFolderPath } from "../note-folder";
import { $fragmentRoots, $isNestedListWrapper } from "./blocks";
import { $serializeBlockFragment, markdownFromFragment } from "./copy-markdown";

export type NoteFragment = Omit<NoteExtractInput, "sourceId">;

/**
 * The blocks as Markdown, the way Copy Markdown writes them, with each
 * note-relative image or file link standing in as a token the new Note's
 * folder fills in once its copy of the file has a path. Links to the web,
 * `file:` paths and Saves stay as they are.
 */
export function noteFragmentFromBlocks(
  editor: LexicalEditor,
  keys: Iterable<string>,
  nonce: string = crypto.randomUUID().replaceAll("-", ""),
): NoteFragment {
  const assets: Array<NoteExtractAsset> = [];
  const tokens = new Map<string, string>();
  const tokenFor = (href: string): string => {
    const known = tokens.get(href);
    if (known) return known;
    const token = `pond-extract-${nonce}-${assets.length}`;
    tokens.set(href, token);
    assets.push({ token, href, path: noteFolderPath(href) });
    return token;
  };
  const markdown = markdownFromFragment(
    editor.read(() => $serializeBlockFragment(keys)),
    () => {
      for (const { node } of $dfs()) {
        if ($isImageNode(node) && isNoteFolderPath(node.getSrc())) {
          node.replace(
            $createImageNode({
              src: tokenFor(node.getSrc()),
              alt: node.getAlt(),
            }),
          );
        } else if ($isFileNode(node) && isNoteFolderPath(node.getHref())) {
          node.replace(
            $createFileNode({
              href: tokenFor(node.getHref()),
              name: node.getName(),
            }),
          );
        }
      }
    },
  );
  return { markdown, assets };
}

/**
 * Removes the blocks a fragment owns, the same units `noteFragmentFromBlocks`
 * copies: a list item takes its nested lists along, an emptied list or
 * nested-list wrapper goes too, and the items around it keep their depth and
 * order. A section left with no block gets an empty paragraph, so the caret
 * can still land in it. Returns how many blocks went.
 */
export function $removeBlocks(keys: Iterable<string>): number {
  const roots = $fragmentRoots(keys);
  for (const node of roots) {
    if (!node.isAttached()) continue;
    const parent = node.getParent();
    if ($isListItemNode(node) && !$isNestedListWrapper(node)) {
      /** Its wrappers leave first: an item removed between two nested lists would merge them. */
      for (const part of $listItemUnit(node).reverse()) part.remove(true);
      if ($isListNode(parent)) $pruneEmptyListStructure(parent);
      continue;
    }
    node.remove(true);
    if ($isElementNode(parent) && parent.isAttached() && parent.isEmpty()) {
      parent.append($createParagraphNode());
    }
  }
  const root = $getRoot();
  if (root.isEmpty()) root.append($createParagraphNode());
  $setSelection(null);
  return roots.length;
}

export interface ExtractDeps {
  /** Writes the Note's live text to its file, so what is kept and moved is what the user sees. */
  flush(): Promise<boolean>;
  extract(input: NoteExtractInput): Promise<QueryResult<"saves.extractNote">>;
}

export type ExtractOutcome =
  /** The new Note has the blocks and the source no longer does. */
  | { kind: "moved"; id: string; count: number }
  /** Nothing changed anywhere. */
  | { kind: "failed"; error: string }
  /** The new Note has the blocks, but the source still does too, at least on disk. */
  | { kind: "copied"; id: string };

const NOTHING_MOVED = "Couldn't make the new Note. Nothing was moved.";

/**
 * Moves blocks into a new Note. The editor is read-only for the whole move,
 * so nothing typed in the meantime can be lost. The new Note is made and
 * written in full first; only then do the blocks leave the source, in one
 * undoable edit that is written straight away.
 */
export async function extractBlocks(
  editor: LexicalEditor,
  sourceId: string,
  keys: ReadonlyArray<string>,
  deps: ExtractDeps,
): Promise<ExtractOutcome> {
  const editable = editor.isEditable();
  editor.setEditable(false);
  try {
    if (!(await deps.flush().catch(() => false))) {
      return {
        kind: "failed",
        error: "Couldn't save this Note first. Nothing was moved.",
      };
    }
    const fragment = noteFragmentFromBlocks(editor, keys);
    if (!fragment.markdown.trim()) {
      return { kind: "failed", error: "There's nothing to move." };
    }
    const result = await deps
      .extract({ sourceId, ...fragment })
      .catch(() => null);
    if (!result?.ok) {
      return { kind: "failed", error: result?.error ?? NOTHING_MOVED };
    }
    let count = 0;
    try {
      editor.update(
        () => {
          count = $removeBlocks(keys);
        },
        { discrete: true },
      );
    } catch {
      return { kind: "copied", id: result.id };
    }
    if (count === 0 || !(await deps.flush().catch(() => false))) {
      return { kind: "copied", id: result.id };
    }
    return { kind: "moved", id: result.id, count };
  } finally {
    editor.setEditable(editable);
  }
}
