import type { NativeResponse } from "@pond/schema/native";
import { beforeEach, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { importSavedPosts, takeSavedPostsPage } from "./saved-posts";

const PAGE = { id: "run", handle: "janedoe", start: 0, added: 0, reply: {} };
const badges: Array<string> = [];

function answerNative(response: NativeResponse): void {
  Object.assign(fakeBrowser.runtime, {
    sendNativeMessage: async () => response,
  });
}

beforeEach(() => {
  fakeBrowser.reset();
  badges.length = 0;
  Object.assign(fakeBrowser.action, {
    setBadgeText: async ({ text }: { text: string }) => {
      if (text) badges.push(text);
    },
    setBadgeBackgroundColor: async () => {},
    setBadgeTextColor: async () => {},
  });
});

it("passes on what Pond made of the page", async () => {
  const data = { ok: true, count: 10, added: 4, next: 10, known: false };
  answerNative({ ok: true, data });
  expect(await takeSavedPostsPage(PAGE, undefined)).toEqual(data);
  expect(badges).toEqual([]);
});

it.each<[string, NativeResponse]>([
  ["Pond is closed", { ok: false, error: "offline" }],
  ["Pond is too old to know the request", { ok: false, error: "invalid" }],
  [
    "the browser is signed in as someone else",
    { ok: true, data: { ok: false, reason: "other_account" } },
  ],
])("ends the import when %s", async (_case, response) => {
  answerNative(response);
  expect(await takeSavedPostsPage(PAGE, undefined)).toBeNull();
  expect(badges).toEqual(["!"]);
});

it("won't start on another page", async () => {
  const tab = { id: 1, url: "https://www.linkedin.com/feed/" };
  const result = await importSavedPosts(tab);
  expect(result.ok).toBe(false);
});
