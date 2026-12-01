// @vitest-environment node

import { runInContext } from "node:vm";
import type { JsonObject } from "@pond/schema/json";
import { JSDOM } from "jsdom";
import { expect, it } from "vitest";
import { adapt, buildExpression } from "./item";

const PIN_URL = "https://www.pinterest.com/pin/123/";

function pinPage(initialProps: JsonObject): string {
  const first =
    "https://i.pinimg.com/736x/0d/d9/3a/0dd93a1d4268d71d98812aa041dfb8de.jpg";
  return `<!doctype html><html><head></head><body>
<div data-test-id="pin-closeup-image"><img src="${first}"></div>
<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify(initialProps)}</script>
</body></html>`;
}

function carouselProps() {
  const first = "0d/d9/3a/0dd93a1d4268d71d98812aa041dfb8de";
  const second = "7b/fc/7a/7bfc7abe28152c214760167c63e141b6";
  const third = "be/2e/a4/be2ea4d3390868c73beadbbf5473a107";
  const slot = (hash: string) => ({
    images: {
      "236x": {
        url: `https://i.pinimg.com/236x/${hash}.jpg`,
        width: 236,
        height: 314,
      },
      "736x": {
        url: `https://i.pinimg.com/736x/${hash}.jpg`,
        width: 736,
        height: 981,
      },
    },
  });
  return {
    initialReduxState: {
      pins: {
        "123": {
          id: "123",
          title: "Carousel",
          carousel_data: {
            cover_index: 2,
            carousel_slots: [slot(first), slot(second), slot(third)],
          },
        },
      },
    },
  };
}

it("reads carousel slides from the pin resource embedded in page hydration", async () => {
  const dom = new JSDOM(pinPage(carouselProps()), {
    url: PIN_URL,
    runScripts: "outside-only",
  });
  const raw = await runInContext(
    buildExpression("123"),
    dom.getInternalVMContext(),
  );
  const capture = adapt(raw, {
    source: "pinterest",
    url: PIN_URL,
    sourceId: "123",
  });
  const first = "0d/d9/3a/0dd93a1d4268d71d98812aa041dfb8de";
  const second = "7b/fc/7a/7bfc7abe28152c214760167c63e141b6";
  const third = "be/2e/a4/be2ea4d3390868c73beadbbf5473a107";
  expect(capture?.media).toEqual([
    { url: `https://i.pinimg.com/736x/${first}.jpg`, type: "image" },
    { url: `https://i.pinimg.com/736x/${second}.jpg`, type: "image" },
    { url: `https://i.pinimg.com/736x/${third}.jpg`, type: "image" },
  ]);
});

it("keeps mixed hydrated carousel slots in order", async () => {
  const imageHash = "aa/bb/cc/aabbccddeeff00112233445566778899";
  const posterHash = "dd/ee/ff/ddeeff00112233445566778899aabbcc";
  const initialProps = {
    initialReduxState: {
      pins: {
        "123": {
          id: "123",
          carousel_data: {
            carousel_slots: [
              {
                images: {
                  "736x": {
                    url: `https://i.pinimg.com/736x/${imageHash}.jpg`,
                    width: 736,
                    height: 981,
                  },
                },
                videos: null,
              },
              {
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
        },
      },
    },
  };
  const dom = new JSDOM(pinPage(initialProps), {
    url: PIN_URL,
    runScripts: "outside-only",
  });
  const raw = await runInContext(
    buildExpression("123"),
    dom.getInternalVMContext(),
  );
  const capture = adapt(raw, {
    source: "pinterest",
    url: PIN_URL,
    sourceId: "123",
  });
  expect(capture?.media).toEqual([
    { url: `https://i.pinimg.com/736x/${imageHash}.jpg`, type: "image" },
    {
      url: "https://v1.pinimg.com/videos/clip.mp4",
      type: "video",
      posterUrl: `https://i.pinimg.com/736x/${posterHash}.jpg`,
    },
  ]);
});

function pageContext(html: string) {
  return new JSDOM(html, {
    url: PIN_URL,
    runScripts: "outside-only",
  }).getInternalVMContext();
}

it("keeps the pin image when the page has no carousel", async () => {
  const image = "https://i.pinimg.com/736x/single.jpg";
  const raw = await runInContext(
    buildExpression("123"),
    pageContext(`<!doctype html><html><head>
<meta property="og:title" content="Record player"></head><body>
<div data-test-id="pin-closeup-image"><img src="${image}"></div>
<script id="__PWS_INITIAL_PROPS__" type="application/json">${JSON.stringify({ initialReduxState: { pins: { "123": { id: "123", title: "Record player" } } } })}</script>
</body></html>`),
  );
  const capture = adapt(raw, {
    source: "pinterest",
    url: PIN_URL,
    sourceId: "123",
  });
  expect(capture?.media).toEqual([{ url: image, type: "image" }]);
});

it("keeps the pin video and its poster when the page has no carousel", async () => {
  const poster = "https://i.pinimg.com/736x/poster.jpg";
  const clip = "https://v1.pinimg.com/videos/clip.mp4";
  const raw = await runInContext(
    buildExpression("123"),
    pageContext(`<!doctype html><html><head></head><body>
<div data-test-id="pin-closeup-image"><img src="${poster}"></div>
<video src="${clip}" poster="${poster}"></video>
</body></html>`),
  );
  const capture = adapt(raw, {
    source: "pinterest",
    url: PIN_URL,
    sourceId: "123",
  });
  expect(capture?.media).toEqual([
    { url: clip, type: "video", posterUrl: poster },
  ]);
});
