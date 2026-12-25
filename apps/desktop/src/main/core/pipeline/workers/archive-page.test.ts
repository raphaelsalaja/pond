import { PrefsSchema } from "@pond/schema/db";
import type { Save, SaveFile, Source } from "@pond/schema/db";
import { storedAsRawJson } from "@pond/schema/raw-schema";
import { describe, expect, it } from "vitest";
import type { WriteFileArgs } from "./apply";
import { hasWarcArchive, runArchivePage } from "./archive-page";
import type { ArchiveScope } from "./archive-page";

const preview: SaveFile = {
  kind: "image",
  path: "preview.jpg",
  sha256: "abc",
  size: 4,
};

type Crawl = {
  pages: Array<{ url: string; title: string }>;
  warc: { path: string; size: number } | null;
  authWalled: boolean;
  cleanup: () => Promise<void>;
};

function setup(
  autoArchive: boolean,
  origin: { source: Source; url: string } = {
    source: "web",
    url: "https://example.com/notes",
  },
  crawl?: Crawl,
) {
  const save = {
    ...origin,
    title: "Notes",
    description: "A short page",
    mediaUrl: "https://example.com/preview.jpg",
    files: [preview],
    /** SAFETY: null is a valid `rawJson`; the assertion only widens the literal so tests can assign a document capture. */
    rawJson: null as Save["rawJson"],
  };
  const crawls: Array<[URL, ArchiveScope]> = [];
  const calls = {
    autoArchive: 0,
    crawls,
    persists: 0,
    cleanups: 0,
    uncounted: 0,
  };
  const cleanup = async () => {
    calls.cleanups += 1;
  };
  const runtime = {
    readSave: async () => save,
    autoArchive: async () => {
      calls.autoArchive += 1;
      return autoArchive;
    },
    isOnline: () => true,
    uncountTry: async () => {
      calls.uncounted += 1;
    },
    crawlSite: async (rootUrl: URL, scope: ArchiveScope) => {
      calls.crawls.push([rootUrl, scope]);
      return (
        crawl ?? {
          pages: [{ url: save.url, title: save.title }],
          warc: { path: "/tmp/pond-archive/archive.warc", size: 4 },
          authWalled: false,
          cleanup,
        }
      );
    },
    persistArchive: async (_saveId: string, files: Array<WriteFileArgs>) => {
      calls.persists += 1;
      save.files = [
        ...save.files,
        ...files.map((file) => ({
          kind: file.kind,
          path: file.filename,
          sha256: "archived",
          size: file.bytes?.byteLength ?? file.size ?? 0,
        })),
      ];
    },
  };
  return { save, runtime, calls };
}

const ctx = { signal: new AbortController().signal };

describe("archive_page automatic archive", () => {
  it("defaults to archiving so existing libraries keep today's behavior", () => {
    expect(PrefsSchema.parse({}).storage.autoArchive).toBe(true);
    expect(
      PrefsSchema.parse({ storage: { guardsEnabled: true } }).storage
        .autoArchive,
    ).toBe(true);
    expect(
      PrefsSchema.parse({ storage: { autoArchive: false } }).storage
        .autoArchive,
    ).toBe(false);
  });

  it("writes an archive and keeps the title, description, and preview when archiving is on", async () => {
    const { save, runtime, calls } = setup(true);

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.autoArchive).toBeGreaterThan(0);
    expect(calls.crawls).toHaveLength(1);
    expect(calls.persists).toBe(1);
    expect(calls.cleanups).toBe(1);
    expect(hasWarcArchive(save.files)).toBe(true);
    expect(save.files.map((file) => file.path)).toContain("preview.jpg");
    expect(save).toMatchObject({
      title: "Notes",
      description: "A short page",
      mediaUrl: "https://example.com/preview.jpg",
    });
  });

  it("hands the WARC to persistence by path and removes the crawl's temp files after", async () => {
    const { runtime, calls } = setup(true);
    const written: Array<WriteFileArgs> = [];
    const persist = runtime.persistArchive;
    runtime.persistArchive = async (saveId, files) => {
      expect(calls.cleanups).toBe(0);
      written.push(...files);
      await persist(saveId, files);
    };

    await runArchivePage("save-1", {}, ctx, runtime);

    const warc = written.find((file) => file.kind === "archive");
    expect(warc).toMatchObject({
      sourcePath: "/tmp/pond-archive/archive.warc",
      size: 4,
    });
    expect(warc?.bytes).toBeUndefined();
    expect(calls.cleanups).toBe(1);
  });

  it("skips the browser crawl for a converted text document", async () => {
    const { save, runtime, calls } = setup(true);
    save.rawJson = storedAsRawJson({
      capture: {
        id: save.url,
        source: "web",
        url: save.url,
        extras: { textDocument: true },
      },
    });

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.crawls).toEqual([]);
    expect(calls.persists).toBe(0);
  });

  it("skips the browser crawl for a search results page", async () => {
    const { save, runtime, calls } = setup(true, {
      source: "web",
      url: "https://search.brave.com/search?q=geofence",
    });
    save.rawJson = storedAsRawJson({
      capture: {
        id: save.url,
        source: "web",
        url: save.url,
        extras: {
          search: { engine: "Brave Search", query: "geofence" },
        },
      },
    });

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.crawls).toEqual([]);
    expect(calls.persists).toBe(0);
  });

  it("still archives a search results site when explicitly asked", async () => {
    const { save, runtime, calls } = setup(true, {
      source: "web",
      url: "https://search.brave.com/search?q=geofence",
    });
    save.rawJson = storedAsRawJson({
      capture: {
        id: save.url,
        source: "web",
        url: save.url,
        extras: {
          search: { engine: "Brave Search", query: "geofence" },
        },
      },
    });

    await runArchivePage("save-1", { scope: "site" }, ctx, runtime);

    expect(calls.crawls).toHaveLength(1);
  });

  it("skips the browser crawl for a direct file", async () => {
    const { save, runtime, calls } = setup(true);
    save.rawJson = storedAsRawJson({
      capture: {
        id: save.url,
        source: "web",
        url: save.url,
        media: [
          {
            url: save.url,
            type: "file",
            filename: "field-guide.pdf",
            mimeType: "application/pdf",
          },
        ],
      },
    });

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.crawls).toEqual([]);
    expect(calls.persists).toBe(0);
  });

  it("finishes the save without an archive when the page sits behind a login wall", async () => {
    const { save, runtime, calls } = setup(true, undefined, {
      pages: [],
      warc: null,
      authWalled: true,
      cleanup: async () => {},
    });

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.persists).toBe(0);
    expect(hasWarcArchive(save.files)).toBe(false);
    expect(save.files).toEqual([preview]);
  });

  it("retries when a crawl captures no page and no login wall explains it", async () => {
    const { runtime, calls } = setup(true, undefined, {
      pages: [],
      warc: null,
      authWalled: false,
      cleanup: async () => {},
    });

    await expect(runArchivePage("save-1", {}, ctx, runtime)).rejects.toThrow(
      "no pages captured",
    );
    expect(calls.persists).toBe(0);
  });

  it.each([
    { online: false, attempt: 3, uncounted: 1 },
    { online: false, attempt: 1, uncounted: 0 },
    { online: true, attempt: 3, uncounted: 0 },
  ])(
    "takes back $uncounted launch tries when attempt $attempt of 3 fails with online $online",
    async ({ online, attempt, uncounted }) => {
      const { runtime, calls } = setup(true, undefined, {
        pages: [],
        warc: null,
        authWalled: false,
        cleanup: async () => {},
      });
      runtime.isOnline = () => online;

      await expect(
        runArchivePage(
          "save-1",
          {},
          { ...ctx, attempt, maxAttempts: 3 },
          runtime,
        ),
      ).rejects.toThrow("no pages captured");
      expect(calls.uncounted).toBe(uncounted);
    },
  );

  it("keeps metadata only and writes no archive when automatic archiving is off", async () => {
    const { save, runtime, calls } = setup(false);

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(calls.autoArchive).toBeGreaterThan(0);
    expect(calls.crawls).toEqual([]);
    expect(calls.persists).toBe(0);
    expect(calls.uncounted).toBe(1);
    expect(hasWarcArchive(save.files)).toBe(false);
    expect(save.files).toEqual([preview]);
    expect(save).toMatchObject({
      title: "Notes",
      description: "A short page",
      mediaUrl: "https://example.com/preview.jpg",
    });
  });

  it("still archives a site when asked, with automatic archiving off", async () => {
    const { save, runtime, calls } = setup(false);

    await runArchivePage("save-1", { scope: "site" }, ctx, runtime);

    expect(calls.crawls).toHaveLength(1);
    expect(hasWarcArchive(save.files)).toBe(true);
    expect(save).toMatchObject({
      title: "Notes",
      description: "A short page",
      mediaUrl: "https://example.com/preview.jpg",
    });
  });
});

describe("archive_page for Are.na saves", () => {
  it("archives the page an Are.na Link block points at", async () => {
    const { save, runtime, calls } = setup(true, {
      source: "arena",
      url: "https://en.wikipedia.org/wiki/Community_Memory",
    });

    await runArchivePage("save-1", {}, ctx, runtime);

    expect(
      calls.crawls.map(([rootUrl, scope]) => [rootUrl.href, scope]),
    ).toEqual([["https://en.wikipedia.org/wiki/Community_Memory", "page"]]);
    expect(hasWarcArchive(save.files)).toBe(true);
  });

  it("leaves Are.na blocks that still point at are.na alone", async () => {
    const { save, runtime, calls } = setup(true, {
      source: "arena",
      url: "https://www.are.na/block/9613792",
    });

    await runArchivePage("save-1", { scope: "site" }, ctx, runtime);

    expect(calls.crawls).toEqual([]);
    expect(hasWarcArchive(save.files)).toBe(false);
  });
});
