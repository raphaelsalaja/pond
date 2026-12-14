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
