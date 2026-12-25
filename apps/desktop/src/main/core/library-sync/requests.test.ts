import { readdirSync, readFileSync } from "node:fs";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { machineId } from "./machine-id";
import { pendingRequests, publishRequest } from "./publish-request";
import { processRequests } from "./requests";
import type { RequestHandlers } from "./requests";

const roots: Array<string> = [];

function library(requests: Record<string, Record<string, string>>): string {
  const root = mkdtempSync(join(tmpdir(), "pond-requests-"));
  roots.push(root);
  for (const [id, files] of Object.entries(requests)) {
    const folder = join(root, "requests", id);
    mkdirSync(folder, { recursive: true });
    for (const [name, body] of Object.entries(files)) {
      writeFileSync(join(folder, name), body);
    }
  }
  return root;
}

function recorder() {
  const links: Array<string> = [];
  const files: Array<{ paths: Array<string>; savedAt: Date; id: string }> = [];
  const handlers: RequestHandlers = {
    async saveLink(url) {
      links.push(url);
    },
    async saveFiles(paths, savedAt, id) {
      files.push({ paths, savedAt, id });
    },
  };
  return { links, files, handlers };
}

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

describe("processRequests", () => {
  it("makes one Save when sync and the Library watcher ask at once", async () => {
    const root = library({
      a1: {
        "request.json": JSON.stringify({
          kind: "link",
          url: "https://example.com/once",
          createdAt: "2026-12-14T03:00:00.000Z",
        }),
      },
    });
    const { links, handlers } = recorder();
    const made = await Promise.all([
      processRequests(root, handlers),
      processRequests(root, handlers),
    ]);
    expect(links).toEqual(["https://example.com/once"]);
    expect(made).toEqual([1, 0]);
  });

  it("captures a link, then removes its request", async () => {
    const root = library({
      a1: {
        "request.json": JSON.stringify({
          kind: "link",
          url: "https://example.com/post",
          createdAt: "2026-12-14T03:00:00.000Z",
          deviceName: "iPhone",
        }),
      },
    });
    const { links, handlers } = recorder();
    expect(await processRequests(root, handlers)).toBe(1);
    expect(links).toEqual(["https://example.com/post"]);
    expect(existsSync(join(root, "requests", "a1"))).toBe(false);
  });

  it("imports files in their order with the phone's save time", async () => {
    const root = library({
      b2: {
        "IMG_2.jpg": "two",
        "IMG_1.jpg": "one",
        "request.json": JSON.stringify({
          kind: "files",
          files: ["IMG_1.jpg", "IMG_2.jpg"],
          createdAt: "2026-12-14T03:00:00.000Z",
        }),
      },
    });
    const { files, handlers } = recorder();
    expect(await processRequests(root, handlers)).toBe(1);
    expect(files[0]?.paths).toEqual([
      join(root, "requests", "b2", "IMG_1.jpg"),
      join(root, "requests", "b2", "IMG_2.jpg"),
    ]);
    expect(files[0]?.savedAt.toISOString()).toBe("2026-12-14T03:00:00.000Z");
    expect(files[0]?.id).toBe("b2");
  });

  it("waits while request.json or a listed file hasn't arrived", async () => {
    const root = library({
      c3: { "IMG_1.jpg": "one" },
      d4: {
        "request.json": JSON.stringify({
          kind: "files",
          files: ["IMG_1.jpg", "IMG_2.jpg"],
          createdAt: "2026-12-14T03:00:00.000Z",
        }),
        "IMG_1.jpg": "one",
      },
    });
    const { files, handlers } = recorder();
    expect(await processRequests(root, handlers)).toBe(0);
    expect(files).toEqual([]);
    expect(existsSync(join(root, "requests", "c3"))).toBe(true);
    expect(existsSync(join(root, "requests", "d4"))).toBe(true);
  });

  it("keeps a request whose Save failed, for the next sync", async () => {
    const root = library({
      e5: {
        "request.json": JSON.stringify({
          kind: "link",
          url: "https://example.com/offline",
          createdAt: "2026-12-14T03:00:00.000Z",
        }),
      },
    });
    const handlers: RequestHandlers = {
      async saveLink() {
        throw new Error("offline");
      },
      async saveFiles() {},
    };
    expect(await processRequests(root, handlers)).toBe(0);
    expect(existsSync(join(root, "requests", "e5"))).toBe(true);
  });

  it("drops a request it can never read, including file names that leave the folder", async () => {
    const root = library({
      f6: { "request.json": "not json" },
      g7: {
        "request.json": JSON.stringify({
          kind: "files",
          files: ["../../metadata.json"],
          createdAt: "2026-12-14T03:00:00.000Z",
        }),
      },
    });
    const { files, handlers } = recorder();
    expect(await processRequests(root, handlers)).toBe(0);
    expect(files).toEqual([]);
    expect(existsSync(join(root, "requests", "f6"))).toBe(false);
    expect(existsSync(join(root, "requests", "g7"))).toBe(false);
  });

  it("does nothing in a Library with no requests", async () => {
    const { handlers } = recorder();
    expect(await processRequests(library({}), handlers)).toBe(0);
  });
});

it("publishes one pending link and lets the existing consumer take it", async () => {
  const root = library({});
  const url = "https://example.org/article";
  const submit = () => publishRequest(root, { url }, async () => {});
  const [first, second] = await Promise.all([submit(), submit()]);
  expect(first).toMatch(/^[a-f0-9]{32}$/);
  expect(second).toBe(first);
  expect(await pendingRequests(root)).toEqual([
    {
      requestId: first,
      kind: "link",
      url,
      createdAt: expect.any(String),
      deviceName: "Pond MCP",
    },
  ]);
  const { handlers, links } = recorder();
  expect(await processRequests(root, handlers)).toBe(1);
  expect(links).toEqual([url]);
  expect(await pendingRequests(root)).toEqual([]);
});

it("keeps staged bytes invisible and cleans up an interrupted publication", async () => {
  const root = library({});
  const filePath = join(root, "sample.txt");
  writeFileSync(filePath, "sample");
  await expect(
    publishRequest(root, { filePath }, async () => {
      expect(await pendingRequests(root)).toEqual([]);
      expect(await processRequests(root, recorder().handlers)).toBe(0);
      throw new Error("interrupted");
    }),
  ).rejects.toThrow("interrupted");
  expect(readdirSync(join(root, "requests"))).toEqual([]);
  const id = await publishRequest(root, { filePath }, async () => {});
  rmSync(filePath);
  expect(readFileSync(join(root, "requests", id, "sample.txt"), "utf8")).toBe(
    "sample",
  );
});

it.skipIf(!machineId())(
  "sweeps only dead local stages after checking edit access",
  async () => {
    const root = library({});
    const dir = join(root, "requests");
    const filePath = join(root, "example.txt");
    writeFileSync(filePath, "example");
    await publishRequest(root, { filePath }, async () => {
      const [live] = readdirSync(dir);
      if (!live) throw new Error("Expected a staging folder");
      const dead = live.replace(`-${process.pid}-`, "-2147483647-");
      expect(dead).not.toBe(live);
      const foreign = dead.replace(
        /^\.mcp-[a-f0-9]{24}/,
        ".mcp-" + "0".repeat(24),
      );
      const legacy = ".mcp-abcdef";
      for (const name of [dead, foreign, legacy]) {
        mkdirSync(join(dir, name));
        writeFileSync(join(dir, name, "partial"), "bytes");
      }
      const capture = { url: "https://example.org/sweep" };
      await expect(
        publishRequest(root, capture, async () => {
          throw new Error("revoked");
        }),
      ).rejects.toThrow("revoked");
      expect(existsSync(join(dir, dead, "partial"))).toBe(true);
      await publishRequest(root, capture, async () => {});
      expect(existsSync(join(dir, dead))).toBe(false);
      expect(readdirSync(dir)).toEqual(
        expect.arrayContaining([live, foreign, legacy]),
      );
    });
  },
);
