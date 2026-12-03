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

  it("reads Bluesky identity, counts, and verification from the public API", async () => {
    const requested: Array<string> = [];
    const request = async (url: string) => {
      requested.push(url);
      return new Response(
        JSON.stringify({
          handle: "vercel.com",
          displayName: "Vercel",
          description: "Build and deploy.",
          avatar: "https://avatars.example/vercel.jpg",
          followersCount: 9000,
          followsCount: 12,
          postsCount: 340,
          verification: { verifiedStatus: "valid" },
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      );
    };
    const capture = await captureProfilePage(
      { url: "https://bsky.app/profile/vercel.com", source: "bluesky" },
      {
        fetchHtml: async () => null,
        renderPageHtml: async () => ({ ok: false, reason: "empty" }),
        request,
      },
    );

    expect(requested).toEqual([
      "https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=vercel.com",
    ]);
    expect(capture).toMatchObject({
      source: "bluesky",
      title: "Vercel",
      description: "Build and deploy.",
      author: {
        name: "Vercel",
        handle: "vercel.com",
        avatarUrl: "https://avatars.example/vercel.jpg",
        verified: true,
      },
      media: [],
      extras: {
        publisher: "Bluesky",
        profile: { followers: 9000, following: 12, posts: 340 },
      },
    });
  });

  it("keeps a recognized Instagram profile tab on the profile harvest path", async () => {
    let fetchedUrl: string | undefined;
    const capture = await captureProfilePage(
      { url: "https://www.instagram.com/nasa/reels/", source: "instagram" },
      {
        fetchHtml: async (url, request) => {
          fetchedUrl = url;
          return pageFetch(INSTAGRAM_HTML)(url, request);
        },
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
        handle: "nasa",
        profileUrl: "https://www.instagram.com/nasa/",
      },
      extras: {
        publisher: "Instagram",
      },
    });
    expect(fetchedUrl).toBe("https://www.instagram.com/nasa/");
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
