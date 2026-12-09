import type { SaveFile } from "@pond/schema/db";
import type { Capture } from "@pond/schema/raw";
import { describe, expect, it } from "vitest";
import { mediaFilesByUrl } from "./card-media-files";

const IMAGE = "https://instagram.example/v/image.jpg?oe=1";
const POSTER = "https://instagram.example/v/poster.jpg?oe=1";

function file(kind: string, path: string): SaveFile {
  return { kind, path, sha256: "", size: 0 };
}

const capture: Capture = {
  id: "C1",
  source: "threads",
  url: "https://www.threads.com/@a/post/C1",
  media: [
    {
      type: "video",
      url: "https://instagram.example/v/clip.mp4",
      posterUrl: POSTER,
    },
    { type: "image", url: IMAGE },
  ],
};

describe("mediaFilesByUrl", () => {
  it("pairs each link with the file at its place among its kind", () => {
    const poster = file("poster", "poster-1.jpg");
    const image = file("image", "media-1.jpg");

    const found = mediaFilesByUrl(capture, [
      file("avatar", "avatar.jpg"),
      poster,
      image,
      file("thumbnail", "media-2.jpg_thumbnail.webp"),
    ]);

    expect(found.get(POSTER)).toBe(poster);
    expect(found.get(IMAGE)).toBe(image);
  });

  it("numbers mixed image and video carousels the way they are written", () => {
    const urls = {
      image1: "https://instagram.example/v/i1.jpg",
      poster1: "https://instagram.example/v/p1.jpg",
      image2: "https://instagram.example/v/i2.jpg",
      poster2: "https://instagram.example/v/p2.jpg",
    };
    const mixed: Capture = {
      ...capture,
      media: [
        { type: "image", url: urls.image1 },
        {
          type: "video",
          url: "https://instagram.example/v/c1.mp4",
          posterUrl: urls.poster1,
        },
        { type: "image", url: urls.image2 },
        {
          type: "video",
          url: "https://instagram.example/v/c2.mp4",
          posterUrl: urls.poster2,
        },
      ],
    };
    const files = {
      image1: file("image", "media-1.jpg"),
      image2: file("image", "media-2.jpg"),
      poster1: file("poster", "poster-1.jpg"),
      poster2: file("poster", "poster-2.jpg"),
    };

    const found = mediaFilesByUrl(mixed, Object.values(files));

    expect(found.get(urls.image1)).toBe(files.image1);
    expect(found.get(urls.image2)).toBe(files.image2);
    expect(found.get(urls.poster1)).toBe(files.poster1);
    expect(found.get(urls.poster2)).toBe(files.poster2);
  });

  it("finds nothing when no file sits at that place", () => {
    const found = mediaFilesByUrl(capture, [file("image", "media-2.jpg")]);

    expect(found.size).toBe(0);
  });
});
