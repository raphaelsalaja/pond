import { EMPTY_QUERY } from "@pond/schema/filters";
import type { LibraryQueryRequest } from "@shared/library-query";
import type { WireSyncAction } from "@shared/wire";
import { afterEach, beforeEach, expect, it } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { bootFirstPage, rememberFirstPage, takeFirstPage } from "./first-page";

const request: LibraryQueryRequest = {
  query: EMPTY_QUERY,
  sortKey: "title",
  sortDir: "asc",
};
const page = {
  ids: ["a"],
  total: 1,
  nextCursor: null,
  libraryId: "library",
  revision: 0,
};
const change: WireSyncAction = {
  id: 1,
  modelName: "save",
  modelId: "b",
  action: "I",
  actor: "user",
  actorReason: null,
  batchId: null,
  data: null,
  prevData: null,
  createdAt: 1,
};
let asked: Array<LibraryQueryRequest> = [];

beforeEach(() => {
  localStorage.clear();
  asked = [];
  bridge.use({
    query: {
      "saves.queryPage": (input) => {
        asked.push(input);
        return page;
      },
    },
  });
});

afterEach(() => {
  void takeFirstPage(request);
  localStorage.clear();
});

it("asks at launch for the list Pond closed on", async () => {
  rememberFirstPage(request);
  bootFirstPage();
  expect(asked).toEqual([request]);
  await expect(takeFirstPage({ ...request, cursor: null })).resolves.toEqual(
    page,
  );
});

it("answers once, so every later request reads the Library again", () => {
  rememberFirstPage(request);
  bootFirstPage();
  expect(takeFirstPage(request)).not.toBeNull();
  expect(takeFirstPage(request)).toBeNull();
});

it("leaves another list, or more of the same one, to ask for itself", () => {
  rememberFirstPage(request);
  bootFirstPage();
  expect(takeFirstPage({ ...request, sortDir: "desc" })).toBeNull();
  bootFirstPage();
  expect(takeFirstPage({ ...request, limit: 500 })).toBeNull();
});

it("drops the page when a Save changes before the list opens", () => {
  rememberFirstPage(request);
  bootFirstPage();
  bridge.emit("onSyncAction", change);
  expect(takeFirstPage(request)).toBeNull();
});

it.each<LibraryQueryRequest>([
  { ...request, sortKey: "random", randomSeed: "4" },
  { ...request, scope: { savedSince: 1 } },
  { ...request, scope: { saveIds: ["a"] } },
])("doesn't ask early for a list that changes every launch", (changing) => {
  rememberFirstPage(request);
  rememberFirstPage(changing);
  bootFirstPage();
  expect(asked).toEqual([]);
});

it("asks for nothing on a first launch or when the stored request is unreadable", () => {
  bootFirstPage();
  rememberFirstPage(request);
  for (const key of Object.keys(localStorage)) localStorage.setItem(key, "{");
  bootFirstPage();
  expect(asked).toEqual([]);
});
