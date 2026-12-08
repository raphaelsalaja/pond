import type { ImportCollection } from "@pond/schema/db";
import { session } from "electron";
import log from "electron-log/main.js";
import type { z } from "zod";
import { acquire, report } from "../../../pipeline/rate-governor";
import { refusedTurn } from "../../../pipeline/request-pace";
import type {
  ListEntry,
  ListHarvestArgs,
  ListHarvestResult,
} from "../list-types";
import {
  BoardFeedResponseSchema,
  BoardsResponseSchema,
  boardFeedUrl,
  boardPinsPage,
  boardsPage,
  boardsUrl,
  collectBoards,
  findBoard,
  resourceFailure,
  walkBoards,
} from "./boards";
import type { BoardListResult, BoardLookup, ResourceFailure } from "./boards";

const CHROME_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 " +
  "(KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36";

/** Pinterest rejects resource calls with 403 "Invalid Resource Request" unless they name the page handler that would issue them. */
const BOARDS_HANDLER = "www/[username]/boards.js";
const BOARD_FEED_HANDLER = "www/[username]/[slug].js";

type ResourceResult<T> =
  | { ok: true; json: T }
  | { ok: false; reason: ResourceFailure };

export function listPinterestBoards(
  partition: string,
  username: string,
  signal?: AbortSignal,
): Promise<BoardListResult> {
  return collectBoards(async (bookmark) => {
    const result = await fetchResource(
      partition,
      boardsUrl(username, bookmark),
      BOARDS_HANDLER,
      BoardsResponseSchema,
      signal,
    );
    return result.ok ? { ok: true, page: boardsPage(result.json) } : result;
  });
}

/** Looks up someone's board by its `user/slug` handle, as the signed-in Account sees it. */
export function findPinterestBoard(
  partition: string,
  handle: string,
  signal: AbortSignal,
): Promise<BoardLookup> {
  const username = handle.split("/")[0] ?? handle;
  return findBoard(handle, async (bookmark) => {
    const result = await fetchResource(
      partition,
      boardsUrl(username, bookmark),
      BOARDS_HANDLER,
      BoardsResponseSchema,
      signal,
    );
    return result.ok ? { ok: true, page: boardsPage(result.json) } : result;
  });
}

/** Reads a board's newest pins, one page like its public feed. */
export async function latestPinterestPins(
  partition: string,
  handle: string,
  signal: AbortSignal,
): Promise<
  { ok: true; entries: Array<ListEntry> } | Extract<BoardLookup, { ok: false }>
> {
  const found = await findPinterestBoard(partition, handle, signal);
  if (!found.ok) return found;
  const result = await fetchResource(
    partition,
    boardFeedUrl(found.board.id, null),
    BOARD_FEED_HANDLER,
    BoardFeedResponseSchema,
    signal,
  );
  return result.ok
    ? { ok: true, entries: boardPinsPage(result.json).items }
    : result;
}

/** Reads every pin on a board, or on all of a person's boards, for a Watch fetching older pins. */
export async function allPinterestPins(
  partition: string,
  handle: string,
  board: boolean,
  signal: AbortSignal,
): Promise<
  { ok: true; entries: Array<ListEntry> } | Extract<BoardLookup, { ok: false }>
> {
  let boards: Array<ImportCollection>;
  if (board) {
    const found = await findPinterestBoard(partition, handle, signal);
    if (!found.ok) return found;
    boards = [found.board];
  } else {
    const listed = await listPinterestBoards(partition, handle, signal);
    if (!listed.ok) return listed;
    boards = listed.boards;
  }
  const walk = await harvestPinterestBoards(
    { knownIds: [], earlyStop: false },
    boards,
    partition,
    signal,
  );
  if (walk.ok) return { ok: true, entries: walk.entries };
  return {
    ok: false,
    reason:
      walk.reason === "auth_required" || walk.reason === "rate_limited"
        ? walk.reason
        : "unknown",
  };
}

export function harvestPinterestBoards(
  args: ListHarvestArgs,
  boards: ReadonlyArray<ImportCollection>,
  partition: string,
  signal?: AbortSignal,
): Promise<ListHarvestResult> {
  return walkBoards(boards, args, async (boardId, bookmark) => {
    const result = await fetchResource(
      partition,
      boardFeedUrl(boardId, bookmark),
      BOARD_FEED_HANDLER,
      BoardFeedResponseSchema,
      signal,
    );
    return result.ok ? { ok: true, page: boardPinsPage(result.json) } : result;
  });
}

async function fetchResource<
  T extends {
    resource_response: {
      status?: string | undefined;
      http_status?: number | undefined;
    };
  },
>(
  partition: string,
  url: string,
  handler: string,
  schema: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<ResourceResult<T>> {
  /** A Watch has a deadline, so a refused turn answers it instead of waiting the pause out. */
  if (signal) {
    const refused = await refusedTurn("pinterest", signal);
    if (refused) return { ok: false, reason: refused };
  } else {
    await acquire("pinterest");
  }
  const ses = session.fromPartition(partition);
  const csrf = await csrfToken(partition);
  const headers = new Headers({
    accept: "application/json, text/javascript, */*; q=0.01",
    "x-requested-with": "XMLHttpRequest",
    "x-pinterest-appstate": "active",
    "x-pinterest-pws-handler": handler,
    referer: "https://www.pinterest.com/",
    "user-agent": CHROME_UA,
  });
  if (csrf) headers.set("x-csrftoken", csrf);
  let res: Response;
  try {
    res = await ses.fetch(url, { headers, signal: signal ?? null });
  } catch (error) {
    log.warn("[pond pinterest-resource] fetch threw", error);
    return { ok: false, reason: "unknown" };
  }
  report("pinterest", {
    ok: res.ok,
    status: res.status,
    headers: res.headers,
  });
  if (res.status === 401 || res.status === 403) {
    return { ok: false, reason: "auth_required" };
  }
  if (res.status === 429) return { ok: false, reason: "rate_limited" };
  if (!res.ok) return { ok: false, reason: "unknown" };
  let json: T;
  try {
    json = schema.parse(JSON.parse(await res.text()));
  } catch {
    return { ok: false, reason: "unknown" };
  }
  const failure = resourceFailure(json);
  if (failure === "rate_limited") {
    report("pinterest", { ok: false, rateLimited: true });
  }
  return failure ? { ok: false, reason: failure } : { ok: true, json };
}

async function csrfToken(partition: string): Promise<string | null> {
  try {
    const cookies = await session
      .fromPartition(partition)
      .cookies.get({ name: "csrftoken" });
    return cookies.find((cookie) => cookie.value.length > 0)?.value ?? null;
  } catch (error) {
    log.warn("[pond pinterest-resource] cookies.get failed", error);
    return null;
  }
}
