import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createFakeS3 } from "./fake-s3";
import { s3ShareHost } from "./host";
import {
  newShareLinkId,
  publishShareLink,
  stopExpiredShareLinks,
  stopSharing,
} from "./publish";
import type { ShareLinkDeps, ShareLinkTarget } from "./publish";
import { readShareLinks } from "./records";

let libraryRoot: string;
let clock: number;

beforeEach(async () => {
  libraryRoot = await mkdtemp(join(tmpdir(), "pond-share-links-"));
  clock = 1000;
});

afterEach(async () => {
  await rm(libraryRoot, { recursive: true, force: true });
});

/** Stages one media file per Save, named by its position, like a real Share Page. */
async function fakeStage(input: {
  target: ShareLinkTarget;
  destination: string;
  pageUrl: string;
}) {
  await mkdir(join(input.destination, "media"), { recursive: true });
  for (const [index] of input.target.ids.entries()) {
    await writeFile(
      join(input.destination, "media", `s${index + 1}-0.webp`),
      "image",
    );
  }
  await writeFile(
    join(input.destination, "index.html"),
    `<a href="${input.pageUrl}">`,
  );
  return { exported: input.target.ids.length };
}

/** Stages one media file per size, in bytes. */
function stageSizes(sizes: Array<number>): ShareLinkDeps["stage"] {
  return async ({ destination }) => {
    await mkdir(join(destination, "media"), { recursive: true });
    for (const [index, size] of sizes.entries()) {
      await writeFile(
        join(destination, "media", `s${index + 1}-0.webp`),
        Buffer.alloc(size),
      );
    }
    await writeFile(join(destination, "index.html"), "page");
    return { exported: sizes.length };
  };
}

type Fetch = ReturnType<typeof createFakeS3>["fetch"];

/** Makes each request take a moment, and notes what else was running when it started. */
function watchRequests(answer: Fetch) {
  const running = new Map<string, number>();
  const starts: Array<{
    method: string;
    file: string;
    size: number;
    others: Array<string>;
    bytes: number;
  }> = [];
  const fetch: Fetch = async (url, init) => {
    const method = init.method ?? "GET";
    const file = new URL(url).pathname.split("/").slice(3).join("/");
    const size = Buffer.isBuffer(init.body) ? init.body.byteLength : 0;
    const request = `${method} ${file}`;
    const others = [...running.keys()];
    running.set(request, size);
    const bytes = [...running.values()].reduce((sum, value) => sum + value, 0);
    starts.push({ method, file, size, others, bytes });
    try {
      await delay(2);
      return await answer(url, init);
    } finally {
      running.delete(request);
    }
  };
  return { fetch, starts };
}

function setup(
  overrides: Partial<ShareLinkDeps> = {},
  wrap: (fetch: Fetch) => Fetch = (fetch) => fetch,
) {
  const s3 = createFakeS3({ bucket: "links" });
  const { fetch, starts } = watchRequests(wrap(s3.fetch));
  const host = s3ShareHost(
    {
      provider: "r2",
      endpoint: "https://account.r2.cloudflarestorage.com",
      region: "auto",
      bucket: "links",
      publicUrl: "https://links.example.com",
      accessKeyId: "key",
      secretAccessKey: "secret",
      expireAfterDays: null,
    },
    { fetch },
  );
  const deps: ShareLinkDeps = {
    libraryRoot,
    host,
    stage: fakeStage,
    describe: async (target) => {
      if (target.folderId) return { kind: "folder", title: "References" };
      if (target.savedViewId) return { kind: "folder", title: "Moodboard" };
      return { kind: "selection", title: `${target.ids.length} Saves` };
    },
    now: () => clock,
    ...overrides,
  };
  return { s3, deps, starts };
}

describe("publishShareLink", () => {
  it("uploads the page last and records the live link", async () => {
    const { s3, deps } = setup();
    const { link, updated } = await publishShareLink(deps, {
      target: { ids: ["a", "b"], folderId: "f1" },
      expiresAt: 5000,
    });
    expect(updated).toBe(false);
    expect(link).toMatchObject({
      kind: "folder",
      title: "References",
      status: "live",
      saves: 2,
      expiresAt: 5000,
      url: `https://links.example.com/${link.id}/index.html`,
    });
    const puts = s3.log.filter((entry) => entry.startsWith("PUT"));
    expect(puts.at(-1)).toBe(`PUT /links/${link.id}/index.html`);
    expect(s3.objects.get(`${link.id}/index.html`)).toMatchObject({
      contentType: "text/html; charset=utf-8",
      cacheControl: "no-cache",
    });
    expect(s3.objects.get(`${link.id}/media/s1-0.webp`)?.cacheControl).toBe(
      "public, max-age=3600",
    );
    expect(await readShareLinks(libraryRoot)).toEqual([link]);
  });

  it("republishes a Folder at the same address and removes files it no longer needs", async () => {
    const { s3, deps } = setup();
    const first = await publishShareLink(deps, {
      target: { ids: ["a", "b"], folderId: "f1" },
    });
    clock = 2000;
    const second = await publishShareLink(deps, {
      target: { ids: ["a"], folderId: "f1" },
    });
    expect(second.updated).toBe(true);
    expect(second.link.id).toBe(first.link.id);
    expect(second.link.createdAt).toBe(1000);
    expect(second.link.updatedAt).toBe(2000);
    expect([...s3.objects.keys()].sort()).toEqual([
      `${first.link.id}/index.html`,
      `${first.link.id}/media/s1-0.webp`,
    ]);
  });

  it("republishes a Smart Folder at the same address after its matches change", async () => {
    const { deps } = setup();
    const first = await publishShareLink(deps, {
      target: { ids: ["a", "b"], savedViewId: "v1" },
    });
    expect(first.link).toMatchObject({
      kind: "folder",
      title: "Moodboard",
      target: { ids: ["a", "b"], savedViewId: "v1" },
    });
    const second = await publishShareLink(deps, {
      target: { ids: ["c", "a", "d"], savedViewId: "v1" },
    });
    expect(second.updated).toBe(true);
    expect(second.link.id).toBe(first.link.id);
    expect(second.link.target.ids).toEqual(["c", "a", "d"]);
    expect(await readShareLinks(libraryRoot)).toHaveLength(1);
  });

  it("keeps a Smart Folder's link apart from a Folder or selection with the same Saves", async () => {
    const { deps } = setup();
    const smart = await publishShareLink(deps, {
      target: { ids: ["a", "b"], savedViewId: "v1" },
    });
    const folder = await publishShareLink(deps, {
      target: { ids: ["a", "b"], folderId: "v1" },
    });
    const selection = await publishShareLink(deps, {
      target: { ids: ["a", "b"] },
    });
    const other = await publishShareLink(deps, {
      target: { ids: ["a", "b"], savedViewId: "v2" },
    });
    expect(
      new Set([smart, folder, selection, other].map(({ link }) => link.id))
        .size,
    ).toBe(4);
  });

  it("uploads eight files at a time, then the page on its own", async () => {
    const counted: Array<string> = [];
    const { s3, deps, starts } = setup({
      stage: stageSizes(Array.from({ length: 30 }, () => 10)),
      progress: async (key) => void counted.push(key),
    });
    const { link } = await publishShareLink(deps, { target: { ids: ["a"] } });
    const peak = Math.max(...starts.map(({ others }) => others.length + 1));
    expect(peak).toBeGreaterThan(1);
    expect(peak).toBeLessThanOrEqual(8);
    expect(starts).toHaveLength(31);
    expect(starts.at(-1)).toMatchObject({ file: "index.html", others: [] });
    expect(counted.sort()).toEqual([...s3.objects.keys()].sort());
    expect(link.keys.toSorted()).toEqual([...s3.objects.keys()].sort());
    expect(link.bytes).toBe(304);
  });

  it("keeps at most 8 MB uploading, and sends a larger file alone", async () => {
    const mb = 1024 * 1024;
    const { deps, starts } = setup({
      stage: stageSizes([9 * mb, 3 * mb, 3 * mb, mb, 3 * mb, 5 * mb, mb]),
    });
    await publishShareLink(deps, { target: { ids: ["a"] } });
    const shared = starts.filter(({ others }) => others.length > 0);
    expect(shared.length).toBeGreaterThan(0);
    expect(Math.max(...shared.map(({ bytes }) => bytes))).toBeLessThanOrEqual(
      8 * mb,
    );
    expect(starts.at(-2)).toMatchObject({ size: 9 * mb, others: [] });
  });

  it("lets running uploads finish before it cleans up a failed update", async () => {
    let sizes = [1, 2];
    let updating = false;
    const failed = Promise.withResolvers<void>();
    const { s3, deps, starts } = setup(
      { stage: (input) => stageSizes(sizes)(input) },
      (fetch) => async (url, init) => {
        const response = await fetch(url, init);
        if (!updating || init.method !== "PUT") return response;
        /** This file reaches the bucket, but the answer never comes back. */
        if (url.endsWith("/s3-0.webp")) {
          failed.resolve();
          throw new Error("The connection dropped.");
        }
        /** The rest are still running when that happens. */
        await failed.promise;
        await delay(20);
        return response;
      },
    );
    const target = { ids: ["a"], folderId: "f1" };
    const { link } = await publishShareLink(deps, { target });
    starts.length = 0;
    updating = true;
    sizes = Array.from({ length: 30 }, (_, index) => index + 1);
    await expect(publishShareLink(deps, { target })).rejects.toThrow(
      "The connection dropped.",
    );
    const puts = starts.filter(({ method }) => method === "PUT");
    expect(puts).toHaveLength(8);
    expect(puts.map(({ file }) => file)).not.toContain("index.html");
    const removals = starts.filter(({ method }) => method === "DELETE");
    expect(removals).toHaveLength(6);
    expect(
      removals.flatMap(({ others }) =>
        others.filter((request) => request.startsWith("PUT")),
      ),
    ).toEqual([]);
    expect([...s3.objects.keys()].sort()).toEqual(link.keys.toSorted());
    expect(await readShareLinks(libraryRoot)).toMatchObject([
      { status: "failed", keys: link.keys },
    ]);
  });

  it("removes a new link's partial upload when it fails", async () => {
    const { s3, deps } = setup({
      progress: async (key) => {
        if (key.endsWith("s2-0.webp")) s3.failNext("PUT", 500, "InternalError");
      },
    });
    await expect(
      publishShareLink(deps, { target: { ids: ["a", "b", "c"] } }),
    ).rejects.toThrow();
    expect(s3.objects.size).toBe(0);
    const [link] = await readShareLinks(libraryRoot);
    expect(link?.status).toBe("failed");
    expect(link?.keys).toEqual([]);
  });
});

describe("stopSharing", () => {
  it("removes every file under the link, even ones a failed upload left", async () => {
    const { s3, deps, starts } = setup();
    const { link } = await publishShareLink(deps, { target: { ids: ["a"] } });
    await deps.host.put(`${link.id}/media/stray.webp`, new Uint8Array(), {
      contentType: "image/webp",
      cacheControl: "",
    });
    /** Recorded but already gone from the bucket: still asked for, like the rest. */
    s3.objects.delete(`${link.id}/media/s1-0.webp`);
    await stopSharing(deps, link.id);
    expect(
      starts
        .filter(({ method }) => method === "DELETE")
        .map(({ file }) => file)
        .sort(),
    ).toEqual(["index.html", "media/s1-0.webp", "media/stray.webp"]);
    expect(s3.objects.size).toBe(0);
    expect(await readShareLinks(libraryRoot)).toEqual([]);
  });

  it("removes eight files at a time and keeps the link when one can't be removed", async () => {
    const { s3, deps, starts } = setup({
      stage: stageSizes(Array.from({ length: 30 }, () => 10)),
    });
    const { link } = await publishShareLink(deps, { target: { ids: ["a"] } });
    s3.failNext("DELETE", 500, "InternalError");
    await expect(stopSharing(deps, link.id)).rejects.toThrow("InternalError");
    expect(s3.objects.size).toBeGreaterThan(0);
    expect(await readShareLinks(libraryRoot)).toEqual([link]);

    await stopSharing(deps, link.id);
    const removals = starts.filter(({ method }) => method === "DELETE");
    expect(Math.max(...removals.map(({ others }) => others.length + 1))).toBe(
      8,
    );
    expect(s3.objects.size).toBe(0);
    expect(await readShareLinks(libraryRoot)).toEqual([]);
  });
});

describe("stopExpiredShareLinks", () => {
  it("stops only the links whose time has come", async () => {
    const { deps } = setup();
    const soon = await publishShareLink(deps, {
      target: { ids: ["a"] },
      expiresAt: 3000,
    });
    const later = await publishShareLink(deps, {
      target: { ids: ["b"] },
      expiresAt: 9000,
    });
    const never = await publishShareLink(deps, { target: { ids: ["c"] } });
    clock = 5000;
    const { stopped, failed } = await stopExpiredShareLinks(deps);
    expect(stopped.map((link) => link.id)).toEqual([soon.link.id]);
    expect(failed).toEqual([]);
    expect(
      (await readShareLinks(libraryRoot)).map((link) => link.id).sort(),
    ).toEqual([later.link.id, never.link.id].sort());
  });
});

describe("newShareLinkId", () => {
  it("makes 26 lowercase base32 characters, different every time", () => {
    const ids = new Set(Array.from({ length: 200 }, newShareLinkId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[a-z2-7]{26}$/);
  });
});
