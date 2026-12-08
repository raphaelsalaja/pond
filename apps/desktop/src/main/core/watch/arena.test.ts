import { expect, it } from "vitest";
import { unpaced } from "../pipeline/request-pace";
import { listArenaWatch } from "./arena";
import type { FetchWatchPage } from "./types";

function page(ids: Array<number>, hasMore: boolean): Response {
  return Response.json({
    data: ids.map((id) => ({ id, base_type: "Block" })),
    meta: { has_more_pages: hasMore },
  });
}

function pagedChannel() {
  const requested: Array<string> = [];
  const fetchPage: FetchWatchPage = async (url) => {
    requested.push(url);
    const number = Number(new URL(url).searchParams.get("page") ?? "1");
    if (number === 1) return page([1, 2], true);
    if (number === 2) return page([3, 4], true);
    return page([5], false);
  };
  return { fetchPage, requested };
}

it("reads only the newest page for a normal check", async () => {
  const { fetchPage, requested } = pagedChannel();
  const result = await listArenaWatch(
    "ideas",
    "channel",
    undefined,
    fetchPage,
    "latest",
    unpaced,
  );
  expect(result.ok && result.entries.map((entry) => entry.sourceId)).toEqual([
    "1",
    "2",
  ]);
  expect(requested).toHaveLength(1);
});

it("pages back to the end for an older-posts walk", async () => {
  const { fetchPage, requested } = pagedChannel();
  const result = await listArenaWatch(
    "ideas",
    "channel",
    undefined,
    fetchPage,
    "older",
    unpaced,
  );
  expect(result.ok && result.entries.map((entry) => entry.sourceId)).toEqual([
    "1",
    "2",
    "3",
    "4",
    "5",
  ]);
  expect(requested).toHaveLength(3);
  expect(requested[2]).toContain("&page=3");
});
