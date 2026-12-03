import { describe, expect, it } from "vitest";
import type { fetchHtml } from "../../pipeline/extractors/sources/web-fetch";
import { captureProfilePage } from "./profile-capture";

const INSTAGRAM_HTML = `<!doctype html><html><head>
<meta property="og:type" content="profile" />
<meta property="og:title" content="NASA (&#064;nasa) &#x2022; Instagram photos and videos" />
<meta property="og:description" content="104M Followers, 95 Following, 5,037 Posts - See Instagram photos and videos from NASA (&#064;nasa)" />
<meta property="og:image" content="https://cdn.example/nasa.jpg?size=150&amp;cache=1" />
</head><body></body></html>`;

const INSTAGRAM_SHELL_HTML = `<!doctype html><html><head>
<title>Instagram</title>
</head><body></body></html>`;

/** Served with a 200 after a redirect to /accounts/login/ when Instagram rate-limits the read. */
const INSTAGRAM_LOGIN_HTML = `<!doctype html><html><head>
<title>Login • Instagram</title>
<meta property="og:title" content="Login &#x2022; Instagram" />
<meta property="og:image" content="https://static.cdninstagram.com/rsrc.php/logo.png" />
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
        avatarUrl: "https://cdn.example/nasa.jpg?size=150&cache=1",
        profileUrl: "https://www.instagram.com/nasa/",
      },
      media: [],
      extras: {
        publisher: "Instagram",
        profile: { followers: 104_000_000, following: 95, posts: 5037 },
      },
    });
  });

  it.each([
    { source: "instagram", url: "https://www.instagram.com/nasa/" },
    { source: "threads", url: "https://www.threads.net/@zuck" },
  ] as const)(
    "requests $source profile metadata without a browser user agent",
    async ({ source, url }) => {
      let userAgent: string | undefined;
      const readHtml: typeof fetchHtml = async (_url, _request, options) => {
        userAgent = options?.userAgent;
        return { kind: "page", html: INSTAGRAM_HTML };
      };

      await captureProfilePage(
        { url, source },
        {
          fetchHtml: readHtml,
          renderPageHtml: async () => ({ ok: false, reason: "empty" }),
        },
      );

      expect(userAgent).toBe("Pond/1.0");
    },
  );

  it("keeps the browser user agent for sources that already serve browsers metadata", async () => {
    let userAgent: string | undefined;
    const readHtml: typeof fetchHtml = async (_url, _request, options) => {
      userAgent = options?.userAgent;
      return { kind: "page", html: INSTAGRAM_HTML };
    };

    await captureProfilePage(
      { url: "https://x.com/NASA", source: "twitter" },
      {
        fetchHtml: readHtml,
        renderPageHtml: async () => ({ ok: false, reason: "empty" }),
      },
    );

    expect(userAgent).toBeUndefined();
  });

  it("renders a profile when the plain html carries no identity metadata", async () => {
    let renders = 0;
    const capture = await captureProfilePage(
      { url: "https://www.instagram.com/nasa/", source: "instagram" },
      {
        fetchHtml: pageFetch(INSTAGRAM_SHELL_HTML),
        renderPageHtml: async () => {
          renders += 1;
          return {
            ok: true,
            html: INSTAGRAM_HTML,
            status: 200,
            finalUrl: "https://www.instagram.com/nasa/",
          };
        },
      },
    );

    expect(renders).toBe(1);
    expect(capture).toMatchObject({
      title: "NASA",
      author: { name: "NASA", handle: "nasa" },
    });
  });

  it.each([
    "https://www.instagram.com/nasa/",
    "https://www.instagram.com/nasa/reels/",
  ])(
    "never takes a login wall's title and image for the identity of %s",
    async (url) => {
      const read: Array<string> = [];
      const finalUrl =
        "https://www.instagram.com/accounts/login/?next=https%3A%2F%2Fwww.instagram.com%2Fnasa%2F";
      const capture = await captureProfilePage(
        { url, source: "instagram" },
        {
          fetchHtml: async (target) => {
            read.push(target);
            return { kind: "page", html: INSTAGRAM_LOGIN_HTML, finalUrl };
          },
          renderPageHtml: async (target) => {
            read.push(target);
            return {
              ok: true,
              html: INSTAGRAM_LOGIN_HTML,
              status: 200,
              finalUrl,
            };
          },
        },
      );

      expect(capture).toBeNull();
      expect(read).toEqual([
        "https://www.instagram.com/nasa/",
        "https://www.instagram.com/nasa/",
      ]);
    },
  );

  it("returns no capture when html and rendering carry no identity metadata", async () => {
    const capture = await captureProfilePage(
      { url: "https://www.instagram.com/nasa/", source: "instagram" },
      {
        fetchHtml: pageFetch(INSTAGRAM_SHELL_HTML),
        renderPageHtml: async () => ({ ok: false, reason: "empty" }),
      },
    );

    expect(capture).toBeNull();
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
