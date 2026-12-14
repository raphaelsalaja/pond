import { $isListItemNode } from "@lexical/list";
import type { ExcerptCreateInput } from "@shared/excerpt-contracts";
import type { QueryResult } from "@shared/query-contracts";
import { $getNodeByKey } from "lexical";
import type { LexicalEditor } from "lexical";
import {
  $canonicalBlockKeys,
  $fragmentRoots,
  $semanticListParent,
} from "./blocks";
import { noteFragmentFromBlocks } from "./extract";

/** Whether a block is selected, or carried along by a selected block above it. */
function $carried(wanted: ReadonlySet<string>, key: string): boolean {
  const node = $getNodeByKey(key);
  if (!node) return false;
  if (wanted.has(key)) return true;
  for (let parent = node.getParent(); parent; parent = parent.getParent()) {
    if (wanted.has(parent.getKey())) return true;
  }
  if (!$isListItemNode(node)) return false;
  for (
    let parent = $semanticListParent(node);
    parent;
    parent = $semanticListParent(parent)
  ) {
    if (wanted.has(parent.getKey())) return true;
  }
  return false;
}

export interface BlockRun {
  /** False when the blocks have a gap between them. */
  contiguous: boolean;
  /** How far down the Note the run starts, 0 to 1. */
  hint: number;
}

/**
 * Whether these blocks, with the nested items they carry, form one run with
 * no gap, and where in the Note the run starts. An Excerpt is one passage, so
 * a selection with a gap is refused.
 */
export function $blockRun(keys: Iterable<string>): BlockRun {
  const order = $canonicalBlockKeys();
  const roots = new Set($fragmentRoots(keys).map((node) => node.getKey()));
  const covered = order
    .map((key, index) => ($carried(roots, key) ? index : -1))
    .filter((index) => index >= 0);
  const first = covered[0];
  const last = covered.at(-1);
  if (first === undefined || last === undefined) {
    return { contiguous: false, hint: 0 };
  }
  return {
    contiguous: last - first + 1 === covered.length,
    hint: order.length > 1 ? first / (order.length - 1) : 0,
  };
}

export interface ExcerptDeps {
  /** Writes the Note's live text to its file, so the Excerpt quotes what the user sees. */
  flush(): Promise<boolean>;
  create(
    input: ExcerptCreateInput,
  ): Promise<QueryResult<"excerpts.createText">>;
}

export type ExcerptOutcome =
  | { kind: "made"; id: string }
  | { kind: "failed"; title: string; error: string };

/**
 * Makes an Excerpt of these blocks. The source never changes: its text is
 * only written first, so the Excerpt and the Note agree.
 */
export async function excerptBlocks(
  editor: LexicalEditor,
  sourceId: string,
  keys: ReadonlyArray<string>,
  deps: ExcerptDeps,
): Promise<ExcerptOutcome> {
  const run = editor.read(() => $blockRun(keys));
  if (!run.contiguous) {
    return {
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: "An Excerpt is one passage. Select blocks next to each other.",
    };
  }
  if (!(await deps.flush().catch(() => false))) {
    return {
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: "Couldn't save this Note first. Try again.",
    };
  }
  const fragment = noteFragmentFromBlocks(editor, keys);
  if (!fragment.markdown.trim()) {
    return {
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: "These blocks have no text to keep.",
    };
  }
  const result = await deps
    .create({ sourceId, ...fragment, hint: run.hint })
    .catch(() => null);
  if (!result?.ok) {
    return {
      kind: "failed",
      title: "Couldn't make an Excerpt",
      error: result?.error ?? "Something went wrong. Try again.",
    };
  }
  return { kind: "made", id: result.excerpt.excerpt.id };
}
