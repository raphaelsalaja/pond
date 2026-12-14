import type { QueryResult } from "@shared/query-contracts";
import type { NoteAppendInput } from "@shared/saves-mutation-contracts";
import type { LexicalEditor } from "lexical";
import { moveBlocks } from "./extract";

export interface AppendDeps {
  /** Writes the Note's live text to its file, so what is kept and moved is what the user sees. */
  flush(): Promise<boolean>;
  append(input: NoteAppendInput): Promise<QueryResult<"saves.appendNote">>;
}

export type AppendOutcome =
  /** The target Note ends with the blocks and the source no longer has them. */
  | { kind: "moved"; count: number }
  /** Nothing changed anywhere. */
  | { kind: "failed"; error: string }
  /** The target Note has the blocks, but the source still does too, at least on disk. */
  | { kind: "copied" };

/**
 * Moves blocks to the end of a Note that already exists. The target gets
 * them, with their files, before they leave the source.
 */
export async function appendBlocks(
  editor: LexicalEditor,
  sourceId: string,
  targetId: string,
  keys: ReadonlyArray<string>,
  deps: AppendDeps,
): Promise<AppendOutcome> {
  const outcome = await moveBlocks(
    editor,
    keys,
    () => deps.flush(),
    (fragment) => deps.append({ sourceId, targetId, ...fragment }),
    "Couldn't add to that Note. Nothing was moved.",
  );
  if (outcome.kind === "failed") return outcome;
  return outcome.kind === "moved"
    ? { kind: "moved", count: outcome.count }
    : { kind: "copied" };
}
