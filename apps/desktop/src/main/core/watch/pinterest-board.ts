import type { WatchedAccount } from "@pond/schema/db";
import type { BoardLookup } from "../refresh/harvest/pinterest/boards";
import type { WatchTarget } from "./resolve";
import type { WatchHarvestResult } from "./types";
import { NoWatchDetailsError } from "./verify";

export interface BoardAccount {
  id: string;
  find: (handle: string) => Promise<BoardLookup>;
}

/** The board exists, but only for people its owner lets in. */
export class BoardAccessError extends Error {
  constructor(readonly reason: "board_private" | "board_hidden") {
    super(
      reason === "board_private"
        ? "This board isn't public. Connect a Pinterest account that can see it."
        : "The connected Pinterest account couldn't open this board.",
    );
  }
}

/** Checks a board in public first, then through the connected Account. */
export async function resolvePinterestBoard(
  target: WatchTarget,
  verify: () => Promise<WatchTarget | null>,
  boardAccount: () => Promise<BoardAccount | null>,
): Promise<WatchTarget | null> {
  let isPrivate = false;
  try {
    const confirmed = await verify();
    if (confirmed) return confirmed;
  } catch (error) {
    if (!(error instanceof NoWatchDetailsError)) throw error;
    isPrivate = true;
  }
  const account = await boardAccount();
  if (!account) {
    if (isPrivate) throw new BoardAccessError("board_private");
    return null;
  }
  const found = await account.find(target.handle);
  if (found.ok) {
    return { ...target, display: found.board.name, via: account.id };
  }
  if (found.reason === "rate_limited") {
    throw new Error("Pinterest could not be checked.");
  }
  if (isPrivate) throw new BoardAccessError("board_hidden");
  return null;
}

/** Keeps the public feed's answer unless the board has none; `readBoard` is null without an Account. */
export async function listPinterestBoardWatch(
  watch: Pick<WatchedAccount, "kind" | "via">,
  feed: WatchHarvestResult,
  readBoard: () => Promise<
    WatchHarvestResult | Extract<BoardLookup, { ok: false }> | null
  >,
): Promise<WatchHarvestResult> {
  if (watch.kind !== "board") return feed;
  /** Only a board added through an Account is known to be private, so only its empty feed counts as missing. */
  const missing = feed.ok
    ? watch.via !== null && feed.entries.length === 0
    : feed.reason === "not_found" || feed.reason === "auth_required";
  if (!missing) return feed;
  const board = await readBoard();
  if (board?.ok) return board;
  if (watch.via === null) return feed;
  return !board || board.reason === "not_found"
    ? { ok: false, reason: "auth_required" }
    : board;
}
