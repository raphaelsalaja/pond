import { CaptureSeedSchema } from "@pond/schema/capture";
import type { JsonObject, JsonValue } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import { isFreshHarvest } from "../pipeline/harvest-freshness";
import { seedFromRelay } from "./relay-seed";
import { substackSeedFromPost } from "./substack-seed";

const NOW = Date.parse("2026-12-07T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const SLUG_URL = "https://lenny.substack.com/p/how-to-price";
const READER_URL = "https://substack.com/home/post/p-151234567";

/**
 * A post the way Substack's `posts/by-id` API returns it and a post page's
 * `window._preloads` carries it (`post` and `pub`), trimmed to the fields the
 * reader uses plus a few it ignores.
 */
function postObject(overrides: JsonObject = {}): JsonObject {
  return {
    post: {
      id: 151_234_567,
      publication_id: 10_845,
      type: "newsletter",
      slug: "how-to-price",
      title: "How to price your product",
      subtitle: "A field guide from 40 founders",
      post_date: "2026-12-05T13:02:11.512Z",
      audience: "everyone",
      canonical_url: SLUG_URL,
      cover_image:
        "https://substack-post-media.s3.amazonaws.com/public/images/cover.png",
      body_html:
        "<p>Pricing is the lever most teams pull last.</p><p>Here is <strong>what works</strong>.</p>",
      wordcount: 9,
      reaction_count: 812,
      comment_count: 41,
      restacks: 30,
      publishedBylines: [
        {
          id: 1234,
          name: "Lenny Rachitsky",
          handle: "lenny",
          photo_url: "https://substack-post-media.s3.amazonaws.com/lenny.png",
          is_guest: false,
        },
      ],
      ...overrides,
    },
    publication: {
      id: 10_845,
      name: "Lenny's Newsletter",
      subdomain: "lenny",
      custom_domain: "www.lennysnewsletter.com",
      logo_url: "https://substack-post-media.s3.amazonaws.com/logo.png",
    },
  };
}

function relay(post: JsonObject, observedAt = NOW - 60_000) {
  return CaptureSeedSchema.parse({ source: "substack", observedAt, post });
}

describe("substackSeedFromPost", () => {
  it("reads the post's text, author, and cover without a scrape", () => {
    const seed = substackSeedFromPost(
      postObject(),
      "lenny.substack.com/p/how-to-price",
    );
    expect(seed).toMatchObject({
      title: "How to price your product",
      description:
        "A field guide from 40 founders\n\nPricing is the lever most teams pull last.\n\nHere is what works.",
      author: "Lenny Rachitsky",
      mediaUrl:
        "https://substack-post-media.s3.amazonaws.com/public/images/cover.png",
      mediaType: "image",
      publishedAt: new Date("2026-12-05T13:02:11.512Z"),
    });
    expect(seed?.rawJson.capture).toMatchObject({
      id: "lenny.substack.com/p/how-to-price",
      source: "substack",
      url: SLUG_URL,
      media: [
        {
          url: "https://substack-post-media.s3.amazonaws.com/public/images/cover.png",
          type: "image",
        },
      ],
      author: { name: "Lenny Rachitsky", handle: "lenny" },
      metrics: { likes: 812, comments: 41 },
      extras: { publisher: "Lenny's Newsletter" },
      article: { subtitle: "A field guide from 40 founders" },
    });
  });

  it("reads a reader link's post by its numeric id", () => {
    const seed = substackSeedFromPost(postObject(), "p-151234567");
    expect(seed?.rawJson.capture?.url).toBe(READER_URL);
  });

  it("reads a post without a cover as text only", () => {
    const seed = substackSeedFromPost(
      postObject({ cover_image: null }),
      "p-151234567",
    );
    expect(seed).toMatchObject({ mediaUrl: null, mediaType: null });
    expect(seed?.rawJson.capture?.media).toEqual([]);
  });

  it("reads nothing for another post, publication, or an empty one", () => {
    expect(substackSeedFromPost(postObject(), "p-999")).toBeNull();
    expect(
      substackSeedFromPost(postObject(), "lenny.substack.com/p/other-post"),
    ).toBeNull();
    expect(
      substackSeedFromPost(postObject(), "astral.substack.com/p/how-to-price"),
    ).toBeNull();
    expect(
      substackSeedFromPost(
        postObject({
          subtitle: null,
          body_html: null,
          truncated_body_text: null,
        }),
        "p-151234567",
      ),
    ).toBeNull();
  });

  it("reads nothing, without throwing, from input it doesn't expect", () => {
    const inputs: Array<JsonValue> = [
      null,
      "post",
      7,
      [],
      {},
      { post: { id: "x" } },
    ];
    for (const bad of inputs) {
      expect(substackSeedFromPost(bad, "p-151234567")).toBeNull();
    }
  });
});

describe("seedFromRelay for Substack", () => {
  it("seeds a Save from the post the page held", () => {
    const seed = seedFromRelay(SLUG_URL, relay(postObject()), NOW);
    expect(seed?.title).toBe("How to price your product");
    expect(seed?.rawJson.extractorId).toBe("substack-relay-seed");
    expect(seed?.rawJson.extractedAt).toBe(
      new Date(NOW - 60_000).toISOString(),
    );
    expect(isFreshHarvest(seed?.rawJson ?? null, NOW)).toBe(true);
  });

  it("seeds a reader-link Save", () => {
    expect(seedFromRelay(READER_URL, relay(postObject()), NOW)).not.toBeNull();
  });

  it("drops a Seed for another post, or past the freshness window", () => {
    expect(
      seedFromRelay(
        "https://lenny.substack.com/p/other-post",
        relay(postObject()),
        NOW,
      ),
    ).toBeNull();
    expect(
      seedFromRelay(SLUG_URL, relay(postObject(), NOW - 2 * DAY_MS), NOW),
    ).toBeNull();
  });

  it("drops a Substack Seed on another Source's Save", () => {
    expect(
      seedFromRelay("https://x.com/alice/status/1", relay(postObject()), NOW),
    ).toBeNull();
  });
});
