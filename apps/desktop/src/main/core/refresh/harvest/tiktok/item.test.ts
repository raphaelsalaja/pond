// @vitest-environment node

import { runInContext } from "node:vm";
import type { JsonValue } from "@pond/schema/json";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { adapt, buildExpression, urlForHarvest } from "./item";

const ID = "7301234567890123456";
const PHOTO_URL = `https://www.tiktok.com/@maker/photo/${ID}`;

const image = (name: string) => ({
  imageURL: {
    urlList: [
      `https://p16.tiktokcdn.com/${name}.jpeg`,
      `https://p19.tiktokcdn.com/${name}.jpeg`,
    ],
  },
  imageWidth: 1080,
  imageHeight: 1440,
});

/** Photo posts carry a `video` too, holding their cover and music. */
const COVER = {
  cover: "https://p16.tiktokcdn.com/cover.jpeg",
  playAddr: "https://v16.tiktokcdn.com/music.mp3",
  duration: 0,
};

interface Post {
  imagePost?: { images: Array<ReturnType<typeof image>> };
  video: { cover: string; playAddr: string; duration: number };
}

async function harvest(post: Post) {
  const hydration = JSON.stringify({
    __DEFAULT_SCOPE__: {
      "webapp.video-detail": {
        itemInfo: {
          itemStruct: {
            id: ID,
            desc: "Pond in spring",
            author: { uniqueId: "maker" },
            ...post,
          },
        },
      },
    },
  });
  const dom = new JSDOM(
    `<!doctype html><body><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${hydration}</script></body>`,
    { url: urlForHarvest(PHOTO_URL), runScripts: "outside-only" },
  );
  let waits = 0;
  Object.assign(dom.window, {
    setTimeout: (fn: () => void) => {
      waits += 1;
      dom.window.document.body.append(
        dom.window.document.createElement("video"),
      );
      return setTimeout(fn, 0);
    },
  });
  const raw: JsonValue = await runInContext(
    buildExpression(ID),
    dom.getInternalVMContext(),
  );
  const capture = adapt(structuredClone(raw), {
    source: "tiktok",
    url: PHOTO_URL,
    sourceId: ID,
  });
  return { capture, waits };
}

describe("TikTok photo post", () => {
  it("opens the address whose page carries the post", () => {
    expect(urlForHarvest(`${PHOTO_URL}?lang=en`)).toBe(
      `https://www.tiktok.com/@maker/video/${ID}?lang=en`,
    );
  });

  it.each([[["one"]], [["one", "two", "three"]]])(
    "captures %j in order without waiting for a video",
    async (names) => {
      const { capture, waits } = await harvest({
        imagePost: { images: names.map(image) },
        video: COVER,
      });
      expect(capture?.url).toBe(PHOTO_URL);
      expect(capture?.media).toEqual(
        names.map((name) => ({
          url: `https://p16.tiktokcdn.com/${name}.jpeg`,
          type: "image",
        })),
      );
      expect(waits).toBe(0);
    },
  );

  it("still waits for a video post's player", async () => {
    const { capture, waits } = await harvest({
      video: {
        playAddr: "https://v16.tiktokcdn.com/clip.mp4",
        cover: COVER.cover,
        duration: 12,
      },
    });
    expect(capture?.media).toEqual([
      {
        url: "https://v16.tiktokcdn.com/clip.mp4",
        type: "video",
        posterUrl: COVER.cover,
      },
    ]);
    expect(capture?.duration).toBe(12);
    expect(waits).toBe(1);
  });
});
