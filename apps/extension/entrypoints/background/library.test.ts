import type { NativeRequest, NativeResponse } from "@pond/schema/native";
import { beforeEach, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { libraryTargets } from "./library";

/** Pond's end of native messaging, which the fake browser leaves out. */
function answerNative(reply: (type: NativeRequest["type"]) => NativeResponse) {
  Object.assign(fakeBrowser.runtime, {
    sendNativeMessage: async (_host: string, request: NativeRequest) =>
      reply(request.type),
  });
}

function openPond() {
  answerNative((type) => {
    if (type === "library.info") return { ok: true, data: { name: "Archive" } };
    if (type === "extension.settings") return { ok: false, error: "invalid" };
    return { ok: true, data: [] };
  });
}

beforeEach(() => {
  fakeBrowser.reset();
});

it("reports an empty Library as connected", async () => {
  openPond();
  expect(await libraryTargets()).toMatchObject({
    unreachable: null,
    name: "Archive",
    folders: [],
  });
});

it("reports why Pond didn't answer and keeps the last Library name", async () => {
  openPond();
  await libraryTargets();
  answerNative(() => ({ ok: false, error: "offline" }));
  expect(await libraryTargets()).toMatchObject({
    unreachable: "offline",
    name: "Archive",
    folders: [],
  });

  answerNative(() => ({ ok: false, error: "host_missing" }));
  expect((await libraryTargets()).unreachable).toBe("host_missing");
});

it("reports Pond as closed when its native host keeps saves", async () => {
  openPond();
  await libraryTargets();
  answerNative(() => ({ ok: false, error: "offline", queue: true }));
  expect(await libraryTargets()).toMatchObject({
    unreachable: "closed",
    name: "Archive",
    folders: [],
  });
});
