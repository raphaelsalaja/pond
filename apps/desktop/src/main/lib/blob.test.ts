import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fetchMediaBatch, isReadableImage, typedDirectFile } from "./blob";
import type { MediaFetcher } from "./download-transfer";

let stagingDir: string;

beforeEach(async () => {
  stagingDir = await mkdtemp(join(tmpdir(), "pond-blob-"));
});

afterEach(async () => {
  await rm(stagingDir, { recursive: true, force: true });
});

const png = () =>
  sharp({
    create: { width: 4, height: 4, channels: 3, background: "#fff" },
  })
    .png()
    .toBuffer();

it("accepts a valid PNG", async () => {
  expect(await isReadableImage(await png())).toBe(true);
});

it("rejects a PNG with a damaged header", async () => {
  const bytes = await png();
  const damaged = Buffer.concat([bytes.subarray(0, 4), bytes.subarray(5)]);
  expect(await isReadableImage(damaged)).toBe(false);
});

it("rejects HTML served as an image", async () => {
  expect(await isReadableImage(Buffer.from("<!doctype html><html>"))).toBe(
    false,
  );
});

it("rejects a PNG cut off before the end", async () => {
  const bytes = await png();
  expect(await isReadableImage(bytes.subarray(0, bytes.length - 20))).toBe(
    false,
  );
});

function ico(payload: Buffer, declaredSize = payload.length): Buffer {
  const header = Buffer.from([0x00, 0x00, 0x01, 0x00, 0x01, 0x00]);
  const entry = Buffer.alloc(16);
  entry.writeUInt32LE(declaredSize, 8);
  entry.writeUInt32LE(header.length + entry.length, 12);
  return Buffer.concat([header, entry, payload]);
}

it("accepts an ICO file that holds a PNG", async () => {
  expect(await isReadableImage(ico(await png()))).toBe(true);
});

it("rejects an ICO file whose entry points past the end", async () => {
  const bytes = await png();
  expect(await isReadableImage(ico(bytes, bytes.length + 100))).toBe(false);
});

const challenge = () =>
  new Response("<html>challenge</html>", {
    status: 429,
    headers: { "x-vercel-mitigated": "challenge" },
  });

it("keeps a direct file's captured filename", async () => {
  const url = "https://files.example.com/download?id=field-guide";
  const [entry] = await fetchMediaBatch(
    [
      {
        url,
        directFile: true,
        filename: "field guide.pdf",
        mimeType: "application/pdf",
      },
    ],
    {
      stagingDir,
      fetcher: async () =>
        new Response(new Uint8Array([0x25, 0x50, 0x44, 0x46]), {
          headers: { "content-type": "application/pdf" },
        }),
    },
  );

  expect(entry?.file?.filename).toBe("field guide.pdf");
  expect(entry?.file?.mimeType).toBe("application/pdf");
});

const webPage = () =>
  new Response("<!doctype html><html></html>", {
    headers: { "content-type": "text/html; charset=utf-8" },
  });

describe("a web page where media should be", () => {
  it("reports a media link that answers with a web page", async () => {
    const [entry] = await fetchMediaBatch(
      [{ url: "https://shop.example/products/widget" }],
      { stagingDir, fetcher: async () => webPage() },
    );

    expect(entry).toMatchObject({ file: null, miss: "not_media" });
  });

  it("keeps a web page the user saved as a file", async () => {
    const [entry] = await fetchMediaBatch(
      [{ url: "https://files.example/notes.html", directFile: true }],
      { stagingDir, fetcher: async () => webPage() },
    );

    expect(entry?.file?.filename).toBe("notes.html");
  });
});

describe("bot challenges", () => {
  const url = "https://site.example/_next/image?url=%2Fa.png&w=3840";

  it("retries a challenged download in the harvest session", async () => {
    const image = await png();
    const sessionUrls: Array<string> = [];
    const challengeFetcher: MediaFetcher = async (requested) => {
      sessionUrls.push(requested);
      return new Response(new Uint8Array(image), {
        headers: { "content-type": "image/png" },
      });
    };

    const [entry] = await fetchMediaBatch([{ url }], {
      stagingDir,
      fetcher: async () => challenge(),
      challengeFetcher,
    });

    expect(sessionUrls).toEqual([url]);
    expect(await readFile(entry?.file?.path ?? "")).toEqual(image);
    expect(entry?.miss).toBeUndefined();
  });

  it("reports a challenge the harvest session cannot pass", async () => {
    const [entry] = await fetchMediaBatch([{ url }], {
      stagingDir,
      fetcher: async () =>
        new Response("", {
          status: 403,
          headers: { "cf-mitigated": "challenge" },
        }),
      challengeFetcher: async () => challenge(),
    });

    expect(entry).toMatchObject({ file: null, miss: "challenged" });
  });

  it("still retries an ordinary rate limit later", async () => {
    const sessionUrls: Array<string> = [];
    const challengeFetcher: MediaFetcher = async (requested) => {
      sessionUrls.push(requested);
      return challenge();
    };

    const [entry] = await fetchMediaBatch([{ url }], {
      stagingDir,
      fetcher: async () => new Response("", { status: 429 }),
      challengeFetcher,
    });

    expect(sessionUrls).toEqual([]);
    expect(entry).toMatchObject({ file: null, miss: "transient" });
  });
});

describe("typedDirectFile", () => {
  const pdf = Buffer.from("%PDF-1.7\n");

  it("names an untyped download from its first bytes", () => {
    expect(
      typedDirectFile("download", "application/octet-stream", pdf),
    ).toEqual({ filename: "download.pdf", mimeType: "application/pdf" });
    expect(typedDirectFile("file.bin", null, pdf)).toEqual({
      filename: "file.pdf",
      mimeType: "application/pdf",
    });
  });

  it("recognises images, video, and archives", async () => {
    expect(typedDirectFile("a", null, await png()).mimeType).toBe("image/png");
    expect(
      typedDirectFile(
        "b",
        "binary/octet-stream",
        Buffer.from([0xff, 0xd8, 0xff, 0xe0]),
      ).filename,
    ).toBe("b.jpg");
    expect(
      typedDirectFile("c", null, Buffer.from("\0\0\0\u0018ftypisom", "latin1"))
        .mimeType,
    ).toBe("video/mp4");
    expect(
      typedDirectFile("d", null, Buffer.from("PK\u0003\u0004", "latin1"))
        .filename,
    ).toBe("d.zip");
  });

  it("trusts a name or header that already says what the file is", () => {
    expect(
      typedDirectFile("report.zip", "application/octet-stream", pdf),
    ).toEqual({ filename: "report.zip", mimeType: "application/octet-stream" });
    expect(typedDirectFile("report", "application/pdf", pdf)).toEqual({
      filename: "report",
      mimeType: "application/pdf",
    });
  });

  it("leaves unknown bytes alone", () => {
    expect(
      typedDirectFile("data", "application/octet-stream", Buffer.from("hello")),
    ).toEqual({ filename: "data", mimeType: "application/octet-stream" });
  });
});

it("names an untyped direct file from its bytes during the batch", async () => {
  const [entry] = await fetchMediaBatch(
    [{ url: "https://bucket.example/objects/8f3a", directFile: true }],
    {
      stagingDir,
      fetcher: async () =>
        new Response(new Uint8Array(Buffer.from("%PDF-1.7\n")), {
          headers: { "content-type": "binary/octet-stream" },
        }),
    },
  );
  expect(entry?.file?.filename).toBe("8f3a.pdf");
  expect(entry?.file?.mimeType).toBe("application/pdf");
});

it("writes each batch file to the staging folder with the hash of its bytes", async () => {
  const bytes = [Buffer.from("first image"), Buffer.from("second image")];
  const entries = await fetchMediaBatch(
    [
      { url: "https://cdn.example/a.jpg" },
      { url: "https://cdn.example/b.jpg" },
    ],
    {
      stagingDir,
      fetcher: async (url) =>
        new Response(
          new Uint8Array(bytes[url.endsWith("a.jpg") ? 0 : 1] ?? []),
          { headers: { "content-type": "image/jpeg" } },
        ),
    },
  );

  expect(entries).toHaveLength(2);
  for (const [index, entry] of entries.entries()) {
    const expected = bytes[index] ?? Buffer.alloc(0);
    expect(entry.file?.path.startsWith(stagingDir)).toBe(true);
    expect(await readFile(entry.file?.path ?? "")).toEqual(expected);
    expect(entry.file).toMatchObject({
      size: expected.byteLength,
      sha256: createHash("sha256").update(expected).digest("hex"),
      mimeType: "image/jpeg",
    });
  }
});

const carouselImage = (name: string) => ({
  url: `https://cdn.example/${name}.jpg`,
});
const carouselVideo = { url: "https://cdn.example/clip.mp4" };
const carouselFetcher: MediaFetcher = async (url) =>
  new Response(new Uint8Array(Buffer.from(url)), {
    headers: {
      "content-type": url.endsWith(".mp4") ? "video/mp4" : "image/jpeg",
    },
  });

describe("mixed carousel names", () => {
  it("numbers images among images when videos join the batch", async () => {
    const entries = await fetchMediaBatch(
      [carouselImage("a"), carouselVideo, carouselImage("b")],
      {
        stagingDir,
        fetcher: carouselFetcher,
      },
    );

    expect(entries.map((entry) => entry.file?.filename)).toEqual([
      "media-1.jpg",
      "video-1.mp4",
      "media-2.jpg",
    ]);
  });

  it("numbers images the same way when videos stay out", async () => {
    const entries = await fetchMediaBatch(
      [carouselImage("a"), carouselImage("b")],
      {
        stagingDir,
        fetcher: carouselFetcher,
      },
    );

    expect(entries.map((entry) => entry.file?.filename)).toEqual([
      "media-1.jpg",
      "media-2.jpg",
    ]);
  });
});

describe("X photo originals", () => {
  const media = "https://pbs.twimg.com/media/Photo1";
  const stored = `${media}?format=webp&name=orig`;

  /** Answers each variant with the status given for it, and 404 for the rest. */
  async function fetchVariants(
    url: string,
    statuses: Record<string, number>,
  ): Promise<{
    entry: Awaited<ReturnType<typeof fetchMediaBatch>>[number] | undefined;
    requested: Array<string>;
  }> {
    const image = await png();
    const requested: Array<string> = [];
    const fetcher: MediaFetcher = async (asked) => {
      requested.push(asked.replace(`${media}?`, ""));
      const status = statuses[asked.replace(`${media}?`, "")] ?? 404;
      return status === 200
        ? new Response(new Uint8Array(image), {
            headers: { "content-type": "image/png" },
          })
        : new Response("", { status });
    };
    const [entry] = await fetchMediaBatch([{ url }], { stagingDir, fetcher });
    return { entry, requested };
  }

  it("downloads the original as a JPEG when X refuses the stored format", async () => {
    const { entry, requested } = await fetchVariants(stored, {
      "format=jpg&name=orig": 200,
    });

    expect(requested).toEqual([
      "format=webp&name=orig",
      "format=jpg&name=orig",
    ]);
    expect(entry?.url).toBe(stored);
    expect(entry?.file).not.toBeNull();
    expect(entry?.miss).toBeUndefined();
  });

  it("downloads the original as a PNG when the upload was one", async () => {
    const { entry, requested } = await fetchVariants(stored, {
      "format=png&name=orig": 200,
    });

    expect(requested).toEqual([
      "format=webp&name=orig",
      "format=jpg&name=orig",
      "format=png&name=orig",
    ]);
    expect(entry?.file).not.toBeNull();
  });

  it("settles for the large size only after both originals are gone", async () => {
    const { entry, requested } = await fetchVariants(stored, {
      "format=webp&name=large": 200,
    });

    expect(requested).toEqual([
      "format=webp&name=orig",
      "format=jpg&name=orig",
      "format=png&name=orig",
      "format=webp&name=large",
    ]);
    expect(entry?.file).not.toBeNull();
  });

  it("retries an original that failed for now instead of taking a smaller size", async () => {
    const { entry, requested } = await fetchVariants(stored, {
      "format=jpg&name=orig": 503,
      "format=webp&name=large": 200,
    });

    expect(requested).toEqual([
      "format=webp&name=orig",
      "format=jpg&name=orig",
    ]);
    expect(entry).toMatchObject({ file: null, miss: "transient" });
  });

  it("reports a photo that is gone in every variant", async () => {
    const { entry, requested } = await fetchVariants(stored, {});

    expect(requested).toHaveLength(4);
    expect(entry).toMatchObject({ url: stored, file: null, miss: "permanent" });
  });

  it("asks once for a missing file from any other site", async () => {
    const url = "https://cdn.example.com/media/Photo1?format=webp&name=orig";
    const requested: Array<string> = [];
    const [entry] = await fetchMediaBatch([{ url }], {
      stagingDir,
      fetcher: async (asked) => {
        requested.push(asked);
        return new Response("", { status: 404 });
      },
    });

    expect(requested).toEqual([url]);
    expect(entry).toMatchObject({ file: null, miss: "permanent" });
  });
});
