import { describe, expect, it } from "vitest";
import { createPostCache } from "@/utils/post-cache";
import { rememberPinterestPins, seedFromPagePayloads } from "./pins";

const PIN_ID = "1093741197553421337";

/** A feed pin as Pinterest's resource API returns it, trimmed to a few fields. */
const pin = {
  id: PIN_ID,
  type: "pin",
  title: "Reading nook",
  images: {
    "736x": { url: "https://i.pinimg.com/736x/aa/bb/cc/nook.jpg" },
    orig: { url: "https://i.pinimg.com/originals/aa/bb/cc/nook.png" },
  },
  pinner: { id: "500000000000000001", type: "user", username: "saver" },
  board: { id: "600000000000000001", type: "board", name: "Rooms" },
};

/** A page of `UserHomefeedResource`. */
const feedResponse = {
  resource_response: {
    status: "success",
    code: 0,
    data: [pin, { type: "story", id: "800000000000000001", objects: [] }],
    bookmark: "Y2JVSG81",
  },
  resource: { name: "UserHomefeedResource", options: { bookmarks: [] } },
};

/** A pin page's Relay query result. */
const relayPin = {
  __typename: "Pin",
  id: "UGluOjEwOTM3NDExOTc1NTM0MjEzMzc=",
  entityId: PIN_ID,
  title: "Reading nook",
  imageLargeUrl: "https://i.pinimg.com/originals/aa/bb/cc/nook.png",
};

const relayResponse = {
  data: { v3GetPinQueryv2: { __typename: "PinResponse", data: relayPin } },
};

describe("rememberPinterestPins", () => {
  it("keeps the pins a feed page returned", () => {
    const pins = createPostCache("pinterest");
    rememberPinterestPins(JSON.stringify(feedResponse), pins, 700);

    expect(pins.seedFor(PIN_ID)).toEqual({
      source: "pinterest",
      observedAt: 700,
      post: pin,
    });
  });

  it("keeps the pin a Relay query returned", () => {
    const pins = createPostCache("pinterest");
    rememberPinterestPins(JSON.stringify(relayResponse), pins, 700);

    expect(pins.seedFor(PIN_ID)).toEqual({
      source: "pinterest",
      observedAt: 700,
      post: relayPin,
    });
  });

  it("skips users, boards and stories", () => {
    const pins = createPostCache("pinterest");
    rememberPinterestPins(JSON.stringify(feedResponse), pins);

    expect(pins.seedFor("500000000000000001")).toBeUndefined();
    expect(pins.seedFor("600000000000000001")).toBeUndefined();
    expect(pins.seedFor("800000000000000001")).toBeUndefined();
  });

  it("keeps a pin's fullest copy when a response repeats it", () => {
    const pins = createPostCache("pinterest");
    const summary = { id: PIN_ID, type: "pin", images: {} };
    rememberPinterestPins(
      JSON.stringify({ ...feedResponse, extra: { pin: summary } }),
      pins,
    );

    expect(pins.seedFor(PIN_ID)).toMatchObject({ post: pin });
  });
});

describe("seedFromPagePayloads", () => {
  it("finds a pin in the page's hydrated state", () => {
    const payloads = [
      "window.dataLayer = [];",
      JSON.stringify({
        initialReduxState: { pins: { [PIN_ID]: pin } },
      }),
    ];

    expect(seedFromPagePayloads(payloads, PIN_ID, 500)).toEqual({
      source: "pinterest",
      observedAt: 500,
      post: pin,
    });
  });

  it("finds a pin the page registered from a server-rendered Relay query", () => {
    const key = encodeURIComponent(JSON.stringify({ queryHash: "abc" }));
    const payloads = [
      `window.__PWS_RELAY_REGISTER_COMPLETED_REQUEST__("${key}", ${JSON.stringify(relayResponse)});`,
    ];

    expect(seedFromPagePayloads(payloads, PIN_ID, 500)).toEqual({
      source: "pinterest",
      observedAt: 500,
      post: relayPin,
    });
  });

  it("finds nothing for a pin the page never received", () => {
    const payloads = [
      JSON.stringify({ initialReduxState: { pins: { a: pin } } }),
    ];

    expect(seedFromPagePayloads(payloads, "42", 500)).toBeUndefined();
  });
});
