import type { JsonObject } from "@pond/schema/json";
import { expect, it } from "vitest";
import { fetchPinterestCapture, parsePinPage } from "./api";

function relayPage(payload: JsonObject): string {
  const key = encodeURIComponent(JSON.stringify({ queryID: "q" }));
  return `<script>window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("${key}", ${JSON.stringify(payload)});</script>`;
}

function pinPayload(title: string, imageUrl?: string): JsonObject {
  const data: JsonObject = { title };
  if (imageUrl) data.imageLargeUrl = imageUrl;
  return {
    data: {
      v3GetPinQueryv2: {
        __typename: "PinResponse",
        data,
      },
    },
  };
}

it("reads the pin from the relay payload", () => {
  const page = parsePinPage(
    relayPage({
      data: {
        v3GetPinQueryv2: {
          __typename: "PinResponse",
          data: {
            title: "Record player",
            imageLargeUrl: "https://i.pinimg.com/a.jpg",
          },
        },
      },
    }),
    "123",
  );
  expect(page.kind).toBe("pin");
  expect(page.kind === "pin" && page.pin.title).toBe("Record player");
});

it("reports a pin Pinterest has removed", () => {
  const page = parsePinPage(
    relayPage({ data: { v3GetPinQueryv2: { __typename: "PinNotFound" } } }),
    "123",
  );
  expect(page).toEqual({ kind: "not_found" });
});

it("reports a page without pin data", () => {
  expect(parsePinPage("<html><title>Pinterest</title></html>", "123")).toEqual({
    kind: "no_pin",
  });
});

it("keeps pin data when a sibling relay call also reports PinNotFound", () => {
  const html = `${relayPage({ data: { v3GetPinQueryv2: { __typename: "PinNotFound" } } })}${relayPage(pinPayload("Record player", "https://i.pinimg.com/a.jpg"))}`;
  const page = parsePinPage(html, "123");
  expect(page.kind).toBe("pin");
  expect(page.kind === "pin" && page.pin.title).toBe("Record player");
});

it("builds a capture from injected pin HTML", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage(pinPayload("Record player", "https://i.pinimg.com/a.jpg")),
      ),
  });
  expect(result.ok).toBe(true);
  expect(result.ok && result.capture.media[0]?.url).toBe(
    "https://i.pinimg.com/a.jpg",
  );
});

it("reports PinNotFound from injected HTML as not_found, not a built capture", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({ data: { v3GetPinQueryv2: { __typename: "PinNotFound" } } }),
      ),
  });
  expect(result).toEqual({ ok: false, reason: "not_found" });
});

it("uses a sized still when the pin has no images_orig", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "Idea pin",
                images_736x: { url: "https://i.pinimg.com/736x/idea.jpg" },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media[0]).toEqual({
    url: "https://i.pinimg.com/736x/idea.jpg",
    type: "image",
  });
});

it("keeps a video pin's clip when images_orig is missing", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "Clip",
                isVideo: true,
                images_736x: { url: "https://i.pinimg.com/736x/poster.jpg" },
                videos: {
                  video_list: {
                    V_720P: { url: "https://v1.pinimg.com/videos/clip.mp4" },
                  },
                },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media[0]).toEqual({
    url: "https://v1.pinimg.com/videos/clip.mp4",
    type: "video",
    posterUrl: "https://i.pinimg.com/736x/poster.jpg",
  });
});

it("reads stills from story pin pages", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "Story",
                storyPinData: {
                  pages: [
                    {
                      blocks: [
                        {
                          image: {
                            images: {
                              orig: {
                                url: "https://i.pinimg.com/originals/story.jpg",
                              },
                            },
                          },
                        },
                      ],
                    },
                  ],
                },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media[0]?.url).toBe(
    "https://i.pinimg.com/originals/story.jpg",
  );
});

function relayCarouselSlot(hash: string, link: string) {
  return {
    link,
    images_236x: {
      url: `https://i.pinimg.com/236x/${hash}.jpg`,
      width: 236,
      height: 314,
    },
    images_736x: {
      url: `https://i.pinimg.com/736x/${hash}.jpg`,
      width: 736,
      height: 981,
    },
  };
}

it("reads every relay carousel slide in slot order", async () => {
  const first = "0d/d9/3a/0dd93a1d4268d71d98812aa041dfb8de";
  const second = "7b/fc/7a/7bfc7abe28152c214760167c63e141b6";
  const third = "be/2e/a4/be2ea4d3390868c73beadbbf5473a107";
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "Carousel",
                link: "https://example.com/pin",
                images_orig: {
                  url: `https://i.pinimg.com/originals/${third}.jpg`,
                },
                carouselData: {
                  index: 2,
                  carouselSlots: [
                    relayCarouselSlot(first, "https://example.com/one"),
                    relayCarouselSlot(second, "https://example.com/two"),
                    relayCarouselSlot(third, "https://example.com/three"),
                  ],
                },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media).toEqual([
    { url: `https://i.pinimg.com/736x/${first}.jpg`, type: "image" },
    { url: `https://i.pinimg.com/736x/${second}.jpg`, type: "image" },
    { url: `https://i.pinimg.com/736x/${third}.jpg`, type: "image" },
  ]);
  expect(result.ok && result.capture.extras?.externalLink).toBe(
    "https://example.com/pin",
  );
});

it("keeps mixed resource carousel slots in order without using slot links", async () => {
  const imageHash = "aa/bb/cc/aabbccddeeff00112233445566778899";
  const posterHash = "dd/ee/ff/ddeeff00112233445566778899aabbcc";
  const pin = {
    carousel_data: {
      cover_index: 1,
      carousel_slots: [
        {
          link: "https://example.com/slot-one",
          images: {
            "236x": {
              url: `https://i.pinimg.com/236x/${imageHash}.jpg`,
              width: 236,
              height: 314,
            },
            "736x": {
              url: `https://i.pinimg.com/736x/${imageHash}.jpg`,
              width: 736,
              height: 981,
            },
          },
        },
        {
          link: "https://example.com/slot-two",
          images: {
            "736x": {
              url: `https://i.pinimg.com/736x/${posterHash}.jpg`,
              width: 736,
              height: 981,
            },
          },
          videos: {
            video_list: {
              V_720P: { url: "https://v1.pinimg.com/videos/clip.mp4" },
            },
          },
        },
      ],
    },
  };
  const html = `${relayPage({
    data: {
      v3GetPinQueryv2: {
        __typename: "PinResponse",
        data: { title: "Mixed carousel", link: "https://example.com/pin" },
      },
    },
  })}<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify({ initialReduxState: { pins: { "123": pin } } })}</script>`;
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () => new Response(html),
  });
  expect(result.ok && result.capture.media).toEqual([
    { url: `https://i.pinimg.com/736x/${imageHash}.jpg`, type: "image" },
    {
      url: "https://v1.pinimg.com/videos/clip.mp4",
      type: "video",
      posterUrl: `https://i.pinimg.com/736x/${posterHash}.jpg`,
    },
  ]);
  expect(result.ok && result.capture.extras?.externalLink).toBe(
    "https://example.com/pin",
  );
});

it("falls back to the pin media when carousel slots are unusable", async () => {
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "Malformed carousel",
                images_orig: {
                  url: "https://i.pinimg.com/originals/cover.jpg",
                },
                carouselData: {
                  carouselSlots: [{ images_orig: null }, { images: null }],
                },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media).toEqual([
    { url: "https://i.pinimg.com/originals/cover.jpg", type: "image" },
  ]);
});

it("keeps a slide's own original, whatever its format, over sized JPEG variants", async () => {
  const hash = "12/34/56/123456789abcdef0123456789abcdef0";
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () =>
      new Response(
        relayPage({
          data: {
            v3GetPinQueryv2: {
              __typename: "PinResponse",
              data: {
                title: "PNG carousel",
                carouselData: {
                  carouselSlots: [
                    {
                      images_736x: {
                        url: `https://i.pinimg.com/736x/${hash}.jpg`,
                      },
                      images_orig: {
                        url: `https://i.pinimg.com/originals/${hash}.png`,
                      },
                    },
                    {
                      images: {
                        "736x": {
                          url: `https://i.pinimg.com/736x/${hash}.jpg`,
                        },
                        orig: {
                          url: `https://i.pinimg.com/originals/${hash}.gif`,
                        },
                      },
                    },
                  ],
                },
              },
            },
          },
        }),
      ),
  });
  expect(result.ok && result.capture.media).toEqual([
    { url: `https://i.pinimg.com/originals/${hash}.png`, type: "image" },
    { url: `https://i.pinimg.com/originals/${hash}.gif`, type: "image" },
  ]);
});

it("reads the hydrated carousel when the relay slot list is empty", async () => {
  const hash = "ab/cd/ef/abcdef0123456789abcdef0123456789";
  const html = `${relayPage({
    data: {
      v3GetPinQueryv2: {
        __typename: "PinResponse",
        data: { title: "Carousel", carouselData: { carouselSlots: [] } },
      },
    },
  })}<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(
    {
      initialReduxState: {
        pins: {
          "123": {
            carousel_data: {
              carousel_slots: [
                {
                  images: {
                    "736x": { url: `https://i.pinimg.com/736x/${hash}.jpg` },
                  },
                },
              ],
            },
          },
        },
      },
    },
  )}</script>`;
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () => new Response(html),
  });
  expect(result.ok && result.capture.media).toEqual([
    { url: `https://i.pinimg.com/736x/${hash}.jpg`, type: "image" },
  ]);
});

it("takes only the carousel from page hydration, never another pin's media", async () => {
  const html = `${relayPage({
    data: {
      v3GetPinQueryv2: {
        __typename: "PinResponse",
        data: {
          title: "Record player",
          link: "https://example.com/pin",
          images_orig: { url: "https://i.pinimg.com/originals/record.jpg" },
        },
      },
    },
  })}<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(
    {
      initialReduxState: {
        pins: {
          "123": {
            id: "123",
            title: "Hydrated title",
            images: {
              orig: { url: "https://i.pinimg.com/originals/hydrated.jpg" },
              "736x": { url: "https://i.pinimg.com/736x/hydrated.jpg" },
              "474x": { url: "https://i.pinimg.com/474x/hydrated.jpg" },
            },
            videos: {
              video_list: {
                V_720P: { url: "https://v1.pinimg.com/videos/x.mp4" },
              },
            },
          },
          "456": {
            id: "456",
            carousel_data: {
              carousel_slots: [
                {
                  images: {
                    "736x": { url: "https://i.pinimg.com/736x/related.jpg" },
                  },
                },
              ],
            },
          },
        },
      },
    },
  )}</script>`;
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () => new Response(html),
  });
  expect(result.ok && result.capture.title).toBe("Record player");
  expect(result.ok && result.capture.media).toEqual([
    { url: "https://i.pinimg.com/originals/record.jpg", type: "image" },
  ]);
});

it("reports PinNotFound even when page hydration carries a carousel", async () => {
  const html = `${relayPage({ data: { v3GetPinQueryv2: { __typename: "PinNotFound" } } })}<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(
    {
      initialReduxState: {
        pins: {
          "123": {
            carousel_data: {
              carousel_slots: [
                {
                  images: {
                    "736x": { url: "https://i.pinimg.com/736x/a.jpg" },
                  },
                },
              ],
            },
          },
        },
      },
    },
  )}</script>`;
  const result = await fetchPinterestCapture({
    sourceId: "123",
    get: async () => new Response(html),
  });
  expect(result).toEqual({ ok: false, reason: "not_found" });
});
