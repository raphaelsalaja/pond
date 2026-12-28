import type { NativeRequest, NativeResponse } from "@pond/schema/native";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { seedForSite, submitCapture } from "./capture";

const POST = "https://x.com/i/web/status/7";
const seed = { source: "twitter", observedAt: 1000, post: { rest_id: "7" } };

describe("seedForSite", () => {
  it("passes a Seed for the site's own Source", () => {
    expect(seedForSite(POST, seed)).toEqual(seed);
  });

  it("passes an Instagram Seed from instagram.com", () => {
    const instagram = { ...seed, source: "instagram", post: { code: "C1" } };
    expect(seedForSite("https://www.instagram.com/p/C1/", instagram)).toEqual(
      instagram,
    );
  });

  it("passes an Are.na Seed from are.na", () => {
    const arena = { ...seed, source: "arena", post: { id: 2_824_521 } };
    expect(seedForSite("https://www.are.na/block/2824521", arena)).toEqual(
      arena,
    );
  });

  it("passes a Substack Seed from a publication's address", () => {
    const substack = { ...seed, source: "substack", post: { post: { id: 1 } } };
    expect(
      seedForSite("https://lenny.substack.com/p/how-to-price", substack),
    ).toEqual(substack);
  });

  it("drops a Seed for another Source, so the save goes out bare", () => {
    expect(seedForSite(POST, { ...seed, source: "threads" })).toBeUndefined();
  });

  it("drops a Seed the page malformed", () => {
    expect(seedForSite(POST, { source: "twitter", post: {} })).toBeUndefined();
    expect(seedForSite(POST, "seed")).toBeUndefined();
    expect(seedForSite(POST, undefined)).toBeUndefined();
  });

  it("drops a Seed too large for the Native host", () => {
    expect(
      seedForSite(POST, { ...seed, post: { text: "x".repeat(300_000) } }),
    ).toBeUndefined();
  });

  it("passes a Cosmos Seed from cosmos.so", () => {
    const cosmos = { ...seed, source: "cosmos", post: { id: 1_834_201 } };
    expect(seedForSite("https://www.cosmos.so/e/1834201", cosmos)).toEqual(
      cosmos,
    );
  });

  it("passes a TikTok Seed from tiktok.com", () => {
    const tiktok = { ...seed, source: "tiktok", post: { id: "7441" } };
    expect(
      seedForSite("https://www.tiktok.com/@maker/video/7441", tiktok),
    ).toEqual(tiktok);
  });

  it("passes a Pinterest Seed from pinterest.com", () => {
    const pin = { ...seed, source: "pinterest", post: { id: "9" } };
    expect(seedForSite("https://www.pinterest.com/pin/9/", pin)).toEqual(pin);
  });

  it("passes a Reddit Seed from a redd.it save", () => {
    const reddit = {
      ...seed,
      source: "reddit",
      post: { kind: "t3", data: { id: "1h8xk2q" } },
    };
    expect(seedForSite("https://redd.it/1h8xk2q", reddit)).toEqual(reddit);
  });

  it("passes a YouTube Seed from youtube.com", () => {
    const video = {
      ...seed,
      source: "youtube",
      post: { videoDetails: { videoId: "dQw4w9WgXcQ" } },
    };
    expect(
      seedForSite("https://www.youtube.com/watch?v=dQw4w9WgXcQ", video),
    ).toEqual(video);
  });

  it("passes a GitHub Seed from github.com", () => {
    const repo = {
      ...seed,
      source: "github",
      post: { html: "<html></html>", url: "https://github.com/vercel/next.js" },
    };
    expect(seedForSite("https://github.com/vercel/next.js", repo)).toEqual(
      repo,
    );
  });
});

/** The native host's end of native messaging, which the fake browser leaves out. */
function answerNative(reply: (request: NativeRequest) => NativeResponse) {
  const sent: Array<NativeRequest> = [];
  Object.assign(fakeBrowser.runtime, {
    sendNativeMessage: async (_host: string, request: NativeRequest) => {
      sent.push(request);
      return reply(request);
    },
  });
  return sent;
}

describe("submitCapture while Pond is closed", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  const request = {
    items: [{ kind: "url" as const, url: "https://example.com/a" }],
    title: "Example",
    metadata: { tags: ["read"], folderIds: ["f1"] },
    cookies: [
      {
        name: "sid",
        value: "secret",
        domain: "example.com",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax" as const,
      },
    ],
    fishId: "koi",
  };

  it("hands the save to a native host that keeps it, without the cookies", async () => {
    const sent = answerNative((message) =>
      message.type === "capture.queue"
        ? { ok: true, data: { queued: true } }
        : { ok: false, error: "offline", queue: true },
    );

    const outcome = await submitCapture(request);

    expect(outcome.status).toBe("queued");
    expect(sent.map((message) => message.type)).toEqual([
      "capture.accept",
      "capture.queue",
    ]);
    expect(sent[1]).toEqual({
      type: "capture.queue",
      draft: {
        id: outcome.id,
        trigger: undefined,
        originUrl: undefined,
        metadata: { tags: ["read"], folderIds: ["f1"] },
        items: request.items,
      },
    });
  });

  it("asks you to open Pond when the native host is an older one", async () => {
    const sent = answerNative(() => ({ ok: false, error: "offline" }));

    const outcome = await submitCapture(request);

    expect(outcome.status).toBe("offline");
    expect(sent.map((message) => message.type)).toEqual(["capture.accept"]);
  });

  it("stays offline when the native host couldn't keep the save", async () => {
    answerNative(() => ({ ok: false, error: "offline", queue: true }));

    expect((await submitCapture(request)).status).toBe("offline");
  });
});
