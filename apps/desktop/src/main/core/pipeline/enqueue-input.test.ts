import { describe, expect, it } from "vitest";
import {
  legacyProfileIdentities,
  normalizeEnqueueItems,
  normalizeUrl,
  saveIdentityForUrl,
} from "./enqueue-input";

describe("normalizeUrl", () => {
  it("removes fragments and tracking parameters without changing content parameters", () => {
    expect(
      normalizeUrl(
        "https://example.com/post?id=42&utm_source=feed&fbclid=abc#comments",
      ),
    ).toBe("https://example.com/post?id=42");
  });

  it("returns invalid input unchanged", () => {
    expect(normalizeUrl("not a url")).toBe("not a url");
  });

  it.each([
    "https://github.com/Vercel/Next.js",
    "https://www.github.com/vercel/next.js/",
    "https://github.com/vercel/next.js.git",
    "https://github.com/vercel/next.js?tab=readme-ov-file#install",
  ])("folds %s onto one repo url", (url) => {
    expect(normalizeUrl(url)).toBe("https://github.com/vercel/next.js");
  });

  it("leaves deeper GitHub links alone", () => {
    expect(normalizeUrl("https://github.com/vercel/next.js/issues/1")).toBe(
      "https://github.com/vercel/next.js/issues/1",
    );
  });

  it("keeps distinct GitHub search queries on their own URLs", () => {
    expect(normalizeUrl("https://github.com/search?q=react")).toBe(
      "https://github.com/search?q=react",
    );
    expect(saveIdentityForUrl("https://github.com/search?q=react")).not.toEqual(
      saveIdentityForUrl("https://github.com/search?q=vue"),
    );
  });

  it("unwraps a Substack share link to the publication's post", () => {
    expect(
      normalizeUrl(
        "https://open.substack.com/pub/lenny/p/how-to-price?utm_source=share",
      ),
    ).toBe("https://lenny.substack.com/p/how-to-price");
  });
});

describe("normalizeEnqueueItems", () => {
  it("deduplicates source identities and merges list kinds in input order", () => {
    const result = normalizeEnqueueItems(
      [
        {
          url: "https://www.youtube.com/watch?v=video-id&si=tracking",
          listKinds: ["liked"],
        },
        {
          url: "https://www.youtube.com/watch?v=video-id",
          listKinds: ["saved"],
        },
      ],
      undefined,
    );

    expect(result.failed).toBe(0);
    expect(result.candidates).toHaveLength(1);
    expect(result.candidates[0]).toMatchObject({
      url: "https://www.youtube.com/watch?v=video-id",
      source: "youtube",
      sourceId: "video-id",
      listKinds: ["liked", "saved"],
    });
  });

  it("counts unsupported inputs without dropping valid candidates", () => {
    const result = normalizeEnqueueItems(
      [
        { url: "mailto:person@example.com" },
        { url: "https://example.com/article" },
      ],
      "toolbar",
    );

    expect(result.failed).toBe(1);
    expect(result.candidates).toMatchObject([
      {
        source: "web",
        listKinds: ["saved"],
      },
    ]);
  });
});

describe("legacyProfileIdentities", () => {
  it("finds the web key every routed profile held before upgrade", () => {
    expect(
      legacyProfileIdentities({
        url: "https://github.com/vercel",
        source: "github",
        sourceId: "profile:vercel",
      }),
    ).toEqual([{ source: "web", sourceId: "https://github.com/vercel" }]);
  });

  it("also finds the unprefixed Cosmos key", () => {
    expect(
      legacyProfileIdentities({
        url: "https://cosmos.so/raphaelsalaja",
        source: "cosmos",
        sourceId: "profile:raphaelsalaja",
      }),
    ).toEqual([
      { source: "web", sourceId: "https://cosmos.so/raphaelsalaja" },
      { source: "cosmos", sourceId: "raphaelsalaja" },
    ]);
  });
});

describe("saveIdentityForUrl", () => {
  it("gives tracking and fragment variants of a page one identity", () => {
    const plain = saveIdentityForUrl("https://example.com/post?id=42");
    expect(plain).not.toBeNull();
    expect(
      saveIdentityForUrl(
        "https://example.com/post?id=42&utm_source=feed#comments",
      ),
    ).toEqual(plain);
  });

  it("matches every spelling of a GitHub repo", () => {
    expect(saveIdentityForUrl("https://github.com/Vercel/Next.js")).toEqual(
      saveIdentityForUrl("https://github.com/vercel/next.js/"),
    );
  });

  it.each(["mobile.twitter.com", "mobile.x.com"])(
    "matches a post on %s to the same post on x.com",
    (host) => {
      expect(
        saveIdentityForUrl(`https://${host}/jack/status/20`),
      ).toMatchObject({ source: "twitter", sourceId: "20" });
    },
  );

  it("has no identity for a URL no Source takes", () => {
    expect(saveIdentityForUrl("not a url")).toBeNull();
  });
});
