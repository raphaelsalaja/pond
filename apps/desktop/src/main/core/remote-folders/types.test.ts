import { expect, it } from "vitest";
import { RemoteFolderError, remoteRequest, safeFileName } from "./types";
import type { RemoteFetch } from "./types";

const APPLE = /^(?:[a-z0-9-]+\.)*icloud\.com$/;

/** Answers each address with a redirect to the next, then with "done". */
function chain(moves: { [from: string]: string }) {
  const calls: Array<{ url: string; authorization: string | undefined }> = [];
  const fetcher: RemoteFetch = async (url, init) => {
    calls.push({ url, authorization: init?.headers?.["Authorization"] });
    const to = moves[url];
    return to
      ? new Response(null, { status: 302, headers: { Location: to } })
      : new Response("done");
  };
  return { fetcher, calls };
}

async function problemOf(request: Promise<Response>): Promise<string> {
  try {
    await request;
  } catch (error) {
    return error instanceof RemoteFolderError ? error.problem : "other";
  }
  return "none";
}

it("follows a redirect to another allowed host", async () => {
  const { fetcher, calls } = chain({
    "https://p01.icloud.com/a": "https://p02.icloud.com/b",
  });

  const response = await remoteRequest(
    fetcher,
    "https://p01.icloud.com/a",
    APPLE,
  );

  expect(await response.text()).toBe("done");
  expect(calls.map((call) => call.url)).toEqual([
    "https://p01.icloud.com/a",
    "https://p02.icloud.com/b",
  ]);
});

it("refuses a redirect that leaves the allowed hosts, at any hop", async () => {
  const { fetcher, calls } = chain({
    "https://p01.icloud.com/a": "https://p02.icloud.com/b",
    "https://p02.icloud.com/b": "https://icloud.com.evil.example/c",
  });

  expect(
    await problemOf(remoteRequest(fetcher, "https://p01.icloud.com/a", APPLE)),
  ).toBe("unreachable");
  expect(calls).toHaveLength(2);
});

it("refuses an address that isn't https or isn't allowed, without asking for it", async () => {
  const { fetcher, calls } = chain({});

  expect(
    await problemOf(remoteRequest(fetcher, "http://p01.icloud.com/a", APPLE)),
  ).toBe("unreachable");
  expect(
    await problemOf(remoteRequest(fetcher, "https://example.com/a", APPLE)),
  ).toBe("unreachable");
  expect(calls).toEqual([]);
});

it("keeps a sign-in from following a redirect to another site", async () => {
  const { fetcher, calls } = chain({
    "https://p01.icloud.com/a": "https://p02.icloud.com/b",
  });

  await remoteRequest(fetcher, "https://p01.icloud.com/a", APPLE, {
    headers: { Authorization: "Bearer token" },
  });

  expect(calls.map((call) => call.authorization)).toEqual([
    "Bearer token",
    undefined,
  ]);
});

it("keeps a file's name within what a disk allows, with its extension", () => {
  expect(safeFileName("a/b:c.png", "x")).toBe("a_b_c.png");
  expect(safeFileName("...", "fallback")).toBe("fallback");
  const long = safeFileName(`${"截".repeat(120)}.heic`, "x");
  expect(Buffer.byteLength(long)).toBeLessThanOrEqual(200);
  expect(long.endsWith("截.heic")).toBe(true);
});
