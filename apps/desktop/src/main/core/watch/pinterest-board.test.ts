import { expect, it } from "vitest";
import type { BoardLookup } from "../refresh/harvest/pinterest/boards";
import { BoardAccessError, listPinterestBoardWatch } from "./pinterest-board";
import { resolveWatchTarget } from "./resolve";
import type { FetchWatchPage, WatchHarvestResult } from "./types";

const LINK = "https://www.pinterest.com/coworker/work-ideas/";
const PUBLIC_PAGE = `<meta name="og:title" content="Work Ideas"><meta name="og:url" content="${LINK}"><meta name="og:image" content="https://i.pinimg.com/a.jpg">`;
const PRIVATE_PAGE = "<html><title></title></html>";

const page =
  (html: string, status = 200): FetchWatchPage =>
  async () =>
    new Response(html, { status });

/** A connected Account whose board lookup answers with `found`. */
const account = (found: BoardLookup) => async () => ({
  id: "account-1",
  find: async (handle: string): Promise<BoardLookup> =>
    handle === "coworker/work-ideas"
      ? found
      : { ok: false, reason: "not_found" },
});

const unused = async () => {
  throw new Error("The Account was used.");
};

const visible: BoardLookup = {
  ok: true,
  board: { id: "915", name: "Work Ideas", pinCount: 3 },
};

it("finds a private board through the connected Account", async () => {
  expect(
    await resolveWatchTarget(
      "pinterest",
      LINK,
      page(PRIVATE_PAGE),
      account(visible),
    ),
  ).toEqual({
    kind: "board",
    handle: "coworker/work-ideas",
    display: "Work Ideas",
    via: "account-1",
  });
});

it("adds a public board without asking for an Account", async () => {
  const target = await resolveWatchTarget(
    "pinterest",
    LINK,
    page(PUBLIC_PAGE),
    unused,
  );
  expect(target).toMatchObject({ display: "Work Ideas" });
  expect(target).not.toHaveProperty("via");
});

it("says a private board needs an Account", async () => {
  await expect(
    resolveWatchTarget("pinterest", LINK, page(PRIVATE_PAGE)),
  ).rejects.toEqual(new BoardAccessError("board_private"));
});

it.each(["not_found", "auth_required", "unknown"] as const)(
  "says the Account can't see a private board (%s)",
  async (reason) => {
    await expect(
      resolveWatchTarget(
        "pinterest",
        LINK,
        page(PRIVATE_PAGE),
        account({ ok: false, reason }),
      ),
    ).rejects.toEqual(new BoardAccessError("board_hidden"));
  },
);

it("doesn't blame the Account while Pinterest is rate limiting", async () => {
  const resolving = resolveWatchTarget(
    "pinterest",
    LINK,
    page(PRIVATE_PAGE),
    account({ ok: false, reason: "rate_limited" }),
  );
  await expect(resolving).rejects.toThrow("Pinterest could not be checked.");
});

it("reports a missing board as missing, with or without an Account", async () => {
  const missing = page("", 404);
  expect(await resolveWatchTarget("pinterest", LINK, missing)).toBeNull();
  expect(
    await resolveWatchTarget(
      "pinterest",
      LINK,
      missing,
      account({ ok: false, reason: "not_found" }),
    ),
  ).toBeNull();
});

const pins: WatchHarvestResult = {
  ok: true,
  entries: [{ sourceId: "1", url: "https://www.pinterest.com/pin/1/" }],
};
const empty: WatchHarvestResult = { ok: true, entries: [] };
const noFeed: WatchHarvestResult = { ok: false, reason: "not_found" };
const privateBoard = { kind: "board", via: "account-1" } as const;
const publicBoard = { kind: "board", via: null } as const;

it.each([
  ["a private board without a feed", privateBoard, noFeed],
  ["a private board with an empty feed", privateBoard, empty],
  ["a board that stopped being public", publicBoard, noFeed],
])("reads %s through the Account", async (_name, watch, feed) => {
  expect(await listPinterestBoardWatch(watch, feed, async () => pins)).toBe(
    pins,
  );
});

it.each([
  ["a public feed", publicBoard, pins],
  ["an empty public board", publicBoard, empty],
  ["a rate limit", privateBoard, { ok: false, reason: "rate_limited" }],
  ["a profile", { kind: "user", via: null }, noFeed],
] as const)("leaves %s alone", async (_name, watch, feed) => {
  expect(await listPinterestBoardWatch(watch, feed, unused)).toBe(feed);
});

it("asks for an Account once a private board can't be read", async () => {
  const needsAccount = { ok: false, reason: "auth_required" };
  expect(
    await listPinterestBoardWatch(privateBoard, noFeed, async () => null),
  ).toEqual(needsAccount);
  expect(
    await listPinterestBoardWatch(privateBoard, noFeed, async () => noFeed),
  ).toEqual(needsAccount);
  expect(
    await listPinterestBoardWatch(publicBoard, noFeed, async () => null),
  ).toEqual(noFeed);
});
