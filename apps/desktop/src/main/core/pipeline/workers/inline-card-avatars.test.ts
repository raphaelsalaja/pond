import type { Capture } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import { loadSharp } from "../../../lib/sharp";
import { inlineCaptureAvatars } from "./inline-card-avatars";

const PHOTO = "https://pbs.twimg.com/media/Photo1.jpg";

function capture(url: string): Capture {
  return {
    id: "post-1",
    source: "threads",
    url: "https://www.threads.net/@alice/post/abc",
    description: "A post",
    media: [{ type: "image", url }],
  };
}

async function jpeg(width: number, height: number, background = "teal") {
  const sharp = await loadSharp();
  const bytes = await sharp({
    create: { width, height, channels: 3, background },
  })
    .jpeg()
    .toBuffer();
  return { bytes, mime: "image/jpeg" };
}

/** Renders one card image from a CDN that has only the given files, and returns what was asked for. */
async function inlineFrom(
  url: string,
  files: Record<string, Awaited<ReturnType<typeof jpeg>>>,
) {
  const requested: Array<string> = [];
  const inlined = await inlineCaptureAvatars(
    capture(url),
    { id: "save-1", files: [] },
    async (candidate) => {
      requested.push(candidate);
      return files[candidate] ?? null;
    },
  );
  const image = inlined.capture.media[0]?.url ?? "";
  return { requested, image, unresolved: inlined.unresolvedCardMedia };
}

async function sizeOf(dataUrl: string) {
  const sharp = await loadSharp();
  const bytes = Buffer.from(dataUrl.split(",")[1] ?? "", "base64");
  const { width, height } = await sharp(bytes).metadata();
  return { width, height };
}

describe("inlineCaptureAvatars card media tracking", () => {
  it("reports card imagery that neither disk nor the remote CDN could provide", async () => {
    const url = "http://127.0.0.1:9/image-1.jpg";

    const inlined = await inlineCaptureAvatars(capture(url), {
      id: "save-1",
      files: [],
    });

    expect(inlined.unresolvedCardMedia).toEqual([url]);
    expect(inlined.capture.media[0]?.url).toBe(url);
  });
});

describe("X card images", () => {
  it("draws a large image from the medium size alone", async () => {
    const { requested, image } = await inlineFrom(`${PHOTO}?name=orig`, {
      [`${PHOTO}?name=medium`]: await jpeg(900, 1200),
      [`${PHOTO}?name=orig`]: await jpeg(3072, 4096),
    });

    expect(requested).toEqual([`${PHOTO}?name=medium`]);
    expect(await sizeOf(image)).toEqual({ width: 825, height: 1100 });
  });

  it("draws a small image from its original", async () => {
    const original = await jpeg(640, 480, "red");
    const { requested, image } = await inlineFrom(`${PHOTO}?name=orig`, {
      [`${PHOTO}?name=medium`]: await jpeg(640, 480),
      [`${PHOTO}?name=orig`]: original,
    });
    const direct = await inlineFrom("https://cdn.example.test/a.jpg", {
      "https://cdn.example.test/a.jpg": original,
    });

    expect(requested).toEqual([`${PHOTO}?name=medium`, `${PHOTO}?name=orig`]);
    expect(image).toBe(direct.image);
    expect(await sizeOf(image)).toEqual({ width: 640, height: 480 });
  });

  it("falls back through the original, large and default sizes", async () => {
    const { requested, image } = await inlineFrom(`${PHOTO}?name=orig`, {
      [PHOTO]: await jpeg(1200, 900),
    });

    expect(requested).toEqual([
      `${PHOTO}?name=medium`,
      `${PHOTO}?name=orig`,
      `${PHOTO}?name=large`,
      PHOTO,
    ]);
    expect(await sizeOf(image)).toEqual({ width: 1100, height: 825 });
  });

  it("keeps a small medium when every other size is gone", async () => {
    const { image, unresolved } = await inlineFrom(`${PHOTO}?name=orig`, {
      [`${PHOTO}?name=medium`]: await jpeg(640, 480),
    });

    expect(unresolved).toBeUndefined();
    expect(await sizeOf(image)).toEqual({ width: 640, height: 480 });
  });

  it.each([
    `${PHOTO}?name=small`,
    PHOTO,
    "https://cdn.example.test/a.jpg?name=orig",
  ])("asks for %s as it is", async (url) => {
    const { requested } = await inlineFrom(url, {
      [url]: await jpeg(1200, 900),
    });

    expect(requested).toEqual([url]);
  });
});
