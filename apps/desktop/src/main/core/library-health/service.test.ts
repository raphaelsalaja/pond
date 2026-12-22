import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MediaWarmSnapshot } from "../../../shared/library-health-contracts";
import type {
  LibraryIntegrityRuntime,
  PayloadInspection,
} from "../library-integrity";
import { OversizedVideoError } from "../pipeline/video-size-limit";
import { createLibraryHealthService } from "./service";
import type { HealthIndexReport, HealthSave, HealthVideoSave } from "./service";
import { createLibraryHealthStore } from "./store";

function noop(): void {}

const roots: Array<string> = [];

afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

const MEDIA: MediaWarmSnapshot = {
  state: "complete",
  prepared: 0,
  remaining: 0,
  currentTitle: null,
  pauseReason: null,
  lastError: null,
  pendingPosters: 0,
  activeSaveIds: [],
  discovering: false,
  failures: [],
};

function file(kind: string, path: string, extra: { custom?: boolean } = {}) {
  return { kind, path, size: 4, sha256: `sha-${path}`, ...extra };
}

function save(
  id: string,
  files: HealthSave["files"],
  status: HealthSave["status"] = "complete",
): HealthSave {
  return {
    id,
    title: `Title ${id}`,
    source: "web",
    sourceId: id,
    url: `https://example.com/${id}`,
    files,
    status,
    blurhash: "L00000fQfQfQfQfQfQfQfQfQfQfQ",
    coverIndex: 0,
  };
}

function healthy(id: string): HealthSave {
  return save(id, [
    file("image", `${id}.png`),
    file("thumbnail", `${id}.png_thumbnail.png`, { custom: true }),
  ]);
}

function videoFailure(
  id: string,
  files: HealthVideoSave["files"],
  error: string,
): HealthVideoSave {
  return {
    id,
    title: `Title ${id}`,
    status: "complete",
    files,
    mediaType: "video",
    rawJson: null,
    source: "youtube",
    videoDownload: { error, attempts: 5, maxAttempts: 5 },
  };
}

async function fixture(
  rows: Array<HealthSave>,
  options: {
    missing?: Array<string>;
    unreadable?: Array<string>;
    index?: HealthIndexReport;
    gate?: Promise<void>;
    videoFailures?: Array<HealthVideoSave>;
    videoSizeLimitMb?: number | null;
  } = {},
) {
  const root = await mkdtemp(join(tmpdir(), "pond-library-health-"));
  roots.push(root);
  const missing = new Set(options.missing);
  const unreadable = new Set(options.unreadable);
  const byId = new Map(rows.map((row) => [row.id, row]));
  const runtime: LibraryIntegrityRuntime = {
    root: () => root,
    listSaves: async () => rows,
    getSave: async () => null,
    async inspectPayload(path, expected): Promise<PayloadInspection> {
      await options.gate;
      const name = basename(path);
      if (unreadable.has(name)) throw new Error(`EACCES: ${name}`);
      return missing.has(name)
        ? { ok: false, size: null, sha256: null, reason: "missing" }
        : {
            ok: true,
            size: expected.size,
            sha256: expected.sha256,
            reason: "ok",
          };
    },
    canRenderThumbnail: async (path) => path.endsWith(".png"),
    async readInfo(path) {
      const row = byId.get(basename(dirname(path)).replace(/\.info$/, ""));
      if (!row) return { status: "missing" };
      return {
        status: "valid",
        fingerprint: row.id,
        value: {
          id: row.id,
          source: row.source,
          sourceId: row.sourceId,
          url: row.url,
          files: row.files.map(({ path, size, sha256 }) => ({
            path,
            size,
            sha256,
          })),
        },
      };
    },
  };
  const store = createLibraryHealthStore(() => join(root, "health"));
  let now = 1000;
  const create = () =>
    createLibraryHealthService({
      now: () => (now += 10),
      libraryId: () => "library-1",
      integrityRuntime: runtime,
      listSaves: async () => rows,
      getSave: async (id) => byId.get(id) ?? null,
      listVideoDownloadFailures: async () => options.videoFailures ?? [],
      listMissingMedia: async () => [],
      verifyIndex: async () =>
        options.index ?? { orphans: [], missing: [], errors: {} },
      readCheck: store.read,
      writeCheck: store.write,
      media: async () => MEDIA,
      folderExists: (id) => !options.index?.missing.includes(id),
      videoSizeLimitMb: async () => options.videoSizeLimitMb,
    });
  return { root, missing, create, service: create() };
}

async function settled(service: ReturnType<typeof createLibraryHealthService>) {
  /** The check walks real files, which can take seconds on the Windows runner. */
  await vi.waitFor(
    async () => {
      const { job } = await service.overview();
      expect(job?.status).not.toBe("running");
    },
    { timeout: 10_000 },
  );
  return service.overview();
}

describe("Library Health check", () => {
  it("doesn't check anything until you ask", async () => {
    const { service } = await fixture([healthy("a")]);
    await expect(service.overview()).resolves.toMatchObject({
      check: null,
      job: null,
    });
  });

  it("records what each damaged Save expected and what it found", async () => {
    const { service, create } = await fixture(
      [
        healthy("a"),
        save("broken", [file("image", "broken.png")]),
        save("arriving", [file("image", "arriving.png")], "ingesting"),
        save("clip", [file("video", "clip.mp4")]),
      ],
      {
        missing: ["broken.png", "arriving.png"],
        index: {
          orphans: ["stray"],
          missing: ["gone"],
          errors: { library: "Backup manifest unreadable", ghost: "bad" },
        },
      },
    );

    expect(service.start().status).toBe("running");
    const { check, job } = await settled(service);

    expect(job).toMatchObject({ status: "completed", processed: 4, total: 4 });
    expect(check?.saves).toBe(4);
    expect(check?.counts["invalid-content"]).toBe(1);
    expect(check?.issues).toEqual([
      expect.objectContaining({
        kind: "invalid-content",
        saveId: "broken",
        originals: "unusable",
        files: [
          {
            path: "broken.png",
            kind: "image",
            expectedSize: 4,
            foundSize: null,
            finding: "missing",
          },
        ],
      }),
    ]);
    expect(check?.posters).toEqual([
      { saveId: "clip", title: "Title clip", videos: 1, posters: 0 },
    ]);
    expect(check?.index).toEqual({
      orphans: ["stray"],
      missing: ["gone"],
      unreadable: ["ghost"],
      backupError: "Backup manifest unreadable",
    });
    await expect(create().overview()).resolves.toMatchObject({
      check: { checkedAt: check?.checkedAt, saves: 4 },
    });
  });

  it("doesn't treat Saves that legitimately have no original file as damaged", async () => {
    const { service } = await fixture([
      {
        ...save("repo", [
          file("article", "repo.html"),
          file("avatar", "avatar.png"),
          file("thumbnail", "repo.png_thumbnail.png", { custom: true }),
        ]),
        source: "github",
      },
      save("link", [
        file("article", "link.html"),
        file("source_icon", "source-icon.png"),
        file("thumbnail", "link.png_thumbnail.png", { custom: true }),
      ]),
      { ...save("note", []), source: "local" },
      {
        ...save("clip", [
          file("poster", "clip.mp4_poster.jpg"),
          file("thumbnail", "clip.mp4_poster.jpg_thumbnail.png", {
            custom: true,
          }),
        ]),
        source: "youtube",
      },
    ]);
    service.start();
    const { check } = await settled(service);
    expect(check?.counts["invalid-content"]).toBe(0);
    expect(
      check?.issues.filter((issue) => issue.kind === "invalid-content"),
    ).toEqual([]);
  });

  it("keeps exhausted video downloads as live findings outside the file check", async () => {
    const stopped = videoFailure(
      "stopped",
      [file("poster", "stopped.mp4_poster.jpg")],
      "fetch-video-ytdlp: no video produced for stopped",
    );
    const failures = [
      stopped,
      videoFailure(
        "downloaded",
        [file("video", "downloaded.mp4")],
        "fetch-video-ytdlp: old failure",
      ),
      {
        ...videoFailure(
          "ingesting",
          [file("poster", "ingesting.mp4_poster.jpg")],
          "fetch-video-ytdlp: retrying",
        ),
        status: "ingesting" as const,
      },
    ];
    const { service } = await fixture([], { videoFailures: failures });

    const first = await service.overview();

    expect(first.missingVideos).toEqual([
      {
        saveId: "stopped",
        title: "Title stopped",
        expected: 1,
        found: 0,
        error: "fetch-video-ytdlp: no video produced for stopped",
        attempts: 5,
        maxAttempts: 5,
        cause: "interrupted",
      },
    ]);

    stopped.status = "ingesting";
    const next = await service.overview();
    expect(next.missingVideos).toEqual([]);
  });

  it("doesn't report a video the size limit skipped as missing", async () => {
    const error = new OversizedVideoError("big", 100);
    const { service } = await fixture([], {
      videoFailures: [
        videoFailure("big", [], `${error.name}: ${error.message}`),
      ],
      videoSizeLimitMb: 100,
    });
    expect((await service.overview()).missingVideos).toEqual([]);
  });

  it("surfaces a size-limit skip the raised limit makes worth retrying", async () => {
    const error = new OversizedVideoError("big", 100);
    const { service } = await fixture([], {
      videoFailures: [
        videoFailure("big", [], `${error.name}: ${error.message}`),
      ],
      videoSizeLimitMb: 500,
    });
    expect((await service.overview()).missingVideos).toEqual([
      expect.objectContaining({ saveId: "big", cause: "oversized" }),
    ]);
  });

  it("reads a video that can't download at all as terminal", async () => {
    const { service } = await fixture([], {
      videoFailures: [
        videoFailure(
          "gone",
          [],
          "TerminalError: fetch-video-ytdlp: no video link in the capture for gone",
        ),
      ],
    });
    expect((await service.overview()).missingVideos).toEqual([
      expect.objectContaining({ saveId: "gone", cause: "terminal" }),
    ]);
  });

  it("leaves Saves whose download didn't finish to Downloads", async () => {
    const { service } = await fixture(
      [
        healthy("a"),
        save("dead", [], "failed"),
        save("skipped", [], "skipped"),
      ],
      { index: { orphans: [], missing: ["dead", "skipped"], errors: {} } },
    );
    service.start();
    const { check } = await settled(service);
    expect(check?.issues).toEqual([]);
    expect(check?.counts["invalid-content"]).toBe(0);
    expect(check?.index?.missing).toEqual([]);
  });

  it("lists a Save it couldn't read as unverified instead of healthy", async () => {
    const { service } = await fixture([healthy("a"), healthy("locked")], {
      unreadable: ["locked.png"],
    });
    service.start();
    const { check } = await settled(service);
    expect(check?.issues).toEqual([]);
    expect(check?.unverified).toEqual([
      { saveId: "locked", title: "Title locked", reason: "EACCES: locked.png" },
    ]);
    expect(check?.counts.unverified).toBe(1);
  });

  it("keeps the last result when you cancel a check", async () => {
    let release: () => void = noop;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const { service } = await fixture([healthy("a"), healthy("b")], { gate });
    service.start();
    expect(service.cancel()?.status).toBe("cancelled");
    release();
    const { check, job } = await settled(service);
    expect(job?.status).toBe("cancelled");
    expect(check).toBeNull();
  });

  it("rechecks only the Saves you name and keeps counts exact", async () => {
    const { service, missing } = await fixture(
      [
        save("broken", [file("image", "broken.png")]),
        save("other", [file("image", "other.png")]),
      ],
      {
        missing: ["broken.png", "other.png"],
        index: { orphans: [], missing: ["broken"], errors: {} },
      },
    );
    service.start();
    await settled(service);
    missing.delete("broken.png");

    const next = await service.recheck(["broken"]);

    expect(next?.counts["invalid-content"]).toBe(1);
    expect(
      next?.issues
        .filter((issue) => issue.kind === "invalid-content")
        .map((issue) => issue.saveId),
    ).toEqual(["other"]);
    expect(next?.index?.missing).toEqual([]);
    await expect(service.overview()).resolves.toMatchObject({
      check: { counts: { "invalid-content": 1 } },
    });
  });

  it("caps the stored list but not the count", async () => {
    const rows = Array.from({ length: 2001 }, (_, index) =>
      save(`s${index}`, [file("image", `s${index}.png`)]),
    );
    const { service } = await fixture(rows, {
      missing: rows.map((row) => `${row.id}.png`),
    });
    service.start();
    const { check } = await settled(service);
    expect(check?.counts["invalid-content"]).toBe(2001);
    expect(check?.issues).toHaveLength(2000);
  });
});

describe("Library Health store", () => {
  it("ignores a stored result it can't read", async () => {
    const root = await mkdtemp(join(tmpdir(), "pond-library-health-store-"));
    roots.push(root);
    const store = createLibraryHealthStore(() => root);
    await writeFile(join(root, "library-1.json"), "{ not json", "utf8");
    await expect(store.read("library-1")).resolves.toBeNull();
    await expect(store.read("library-2")).resolves.toBeNull();
  });
});
