import { describe, expect, it } from "vitest";
import type { fetchHtml } from "../../pipeline/extractors/sources/web-fetch";
import { captureProfilePage } from "./profile-capture";

const INSTAGRAM_HTML = `<!doctype html><html><head>
<meta property="og:type" content="profile">
<meta property="og:title" content="NASA (@nasa) • Instagram photos and videos">
<meta property="og:description" content="81M Followers, 72 Following, 4,599 Posts - See Instagram photos and videos from NASA (@nasa)">
<meta property="og:image" content="https://cdn.example/nasa.jpg">
</head><body></body></html>`;

function pageFetch(html: string): typeof fetchHtml {
  return async () => ({ kind: "page" as const, html });
}

describe("captureProfilePage", () => {
  it("builds an identity capture for a strict Instagram profile URL", async () => {
    const capture = await captureProfilePage(
      { url: "https://www.instagram.com/nasa/", source: "instagram" },
      {
        fetchHtml: pageFetch(INSTAGRAM_HTML),
        renderPageHtml: async () => {
          throw new Error("plain html should be enough");
        },
      },
    );

    expect(capture).toMatchObject({
      source: "instagram",
      url: "https://www.instagram.com/nasa/",
      title: "NASA",
      author: {
        name: "NASA",
        handle: "nasa",
        avatarUrl: "https://cdn.example/nasa.jpg",
        profileUrl: "https://www.instagram.com/nasa/",
      },
      media: [],
      extras: {
        publisher: "Instagram",
        profile: { followers: 81_000_000, following: 72, posts: 4599 },
      },
    });
  });

  it("enriches GitHub profiles from the public API when HTML is sparse", async () => {
    const requested: Array<string> = [];
    const request = async (url: string) => {
      requested.push(url);
      return new Response(
        JSON.stringify({
          login: "raphaelsalaja",
          name: "Raphael Salaja",
          bio: "Design engineer.",
          avatar_url: "https://avatars.example/raphael.png",
          followers: 123,
          following: 45,
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const capture = await captureProfilePage(
      { url: "https://github.com/raphaelsalaja", source: "github" },
      {
        fetchHtml: pageFetch("<html><head><title>GitHub</title></head></html>"),
        request,
      },
    );

    expect(requested).toEqual(["https://api.github.com/users/raphaelsalaja"]);
    expect(capture).toMatchObject({
      source: "github",
      title: "Raphael Salaja",
      description: "Design engineer.",
      author: {
        name: "Raphael Salaja",
        handle: "raphaelsalaja",
        avatarUrl: "https://avatars.example/raphael.png",
      },
      extras: {
        profile: { followers: 123, following: 45 },
      },
    });
  });

  it("does not treat post URLs or unmatched source URLs as profiles", async () => {
    await expect(
      captureProfilePage(
        { url: "https://x.com/vercel/status/123", source: "twitter" },
        { fetchHtml: pageFetch("<html></html>") },
      ),
    ).resolves.toBeNull();
    await expect(
      captureProfilePage(
        { url: "https://github.com/acme/pond", source: "github" },
        { fetchHtml: pageFetch("<html></html>") },
      ),
    ).resolves.toBeNull();
  });
});
