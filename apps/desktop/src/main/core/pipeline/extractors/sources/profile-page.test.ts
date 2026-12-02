import { describe, expect, it } from "vitest";
import { parseProfileHtml, profileMatchForUrl } from "./profile-page";

function html(input: {
  title?: string;
  type?: string;
  description?: string;
  image?: string;
  username?: string;
  jsonLd?: unknown;
}): string {
  const jsonLd =
    input.jsonLd === undefined
      ? ""
      : `<script type="application/ld+json">${JSON.stringify(input.jsonLd)}</script>`;
  return `<!doctype html><html><head>
    <title>${input.title ?? ""}</title>
    ${input.type ? `<meta property="og:type" content="${input.type}">` : ""}
    ${input.title ? `<meta property="og:title" content="${input.title}">` : ""}
    ${input.description ? `<meta property="og:description" content="${input.description}">` : ""}
    ${input.image ? `<meta property="og:image" content="${input.image}">` : ""}
    ${input.username ? `<meta property="profile:username" content="${input.username}">` : ""}
    ${jsonLd}
  </head><body></body></html>`;
}

describe("profileMatchForUrl", () => {
  it("recognizes supported profile shapes without matching posts or reserved paths", () => {
    expect(profileMatchForUrl("https://www.instagram.com/nasa/")).toEqual({
      source: "instagram",
      handle: "nasa",
    });
    expect(profileMatchForUrl("https://x.com/vercel")).toEqual({
      source: "twitter",
      handle: "vercel",
    });
    expect(profileMatchForUrl("https://www.youtube.com/@YouTube")).toEqual({
      source: "youtube",
      handle: "youtube",
    });
    expect(profileMatchForUrl("https://github.com/raphaelsalaja")).toEqual({
      source: "github",
      handle: "raphaelsalaja",
    });
    expect(profileMatchForUrl("https://cosmos.so/raphaelsalaja")).toEqual({
      source: "cosmos",
      handle: "raphaelsalaja",
    });
    expect(profileMatchForUrl("https://www.are.na/uma-roy")).toEqual({
      source: "arena",
      handle: "uma-roy",
    });

    expect(profileMatchForUrl("https://twitter.com/vercel")).toEqual({
      source: "twitter",
      handle: "vercel",
    });
    expect(profileMatchForUrl("https://www.threads.com/@zuck")).toEqual({
      source: "threads",
      handle: "zuck",
    });
    expect(profileMatchForUrl("https://staff.tumblr.com/")).toEqual({
      source: "tumblr",
      handle: "staff",
    });
    expect(
      profileMatchForUrl("https://www.tumblr.com/blog/view/staff"),
    ).toEqual({ source: "tumblr", handle: "staff" });

    expect(profileMatchForUrl("https://instagram.com/p/abc123")).toBeNull();
    expect(profileMatchForUrl("https://x.com/tos")).toBeNull();
    expect(
      profileMatchForUrl("https://staff.tumblr.com/post/123456789"),
    ).toBeNull();
    expect(profileMatchForUrl("https://dribbble.com/shots")).toBeNull();
    expect(
      profileMatchForUrl(
        "https://bsky.app/profile/vercel.com/post/3kabc234def56",
      ),
    ).toBeNull();
    expect(profileMatchForUrl("https://x.com/home")).toBeNull();
    expect(profileMatchForUrl("https://x.com/vercel/status/123456")).toBeNull();
    expect(profileMatchForUrl("https://github.com/settings")).toBeNull();
    expect(profileMatchForUrl("https://github.com/acme/pond")).toBeNull();
    expect(profileMatchForUrl("https://cosmos.so/e/abc123")).toBeNull();
  });
});

describe("parseProfileHtml", () => {
  it("parses Instagram's public og identity, avatar, and audience counts", () => {
    const profile = parseProfileHtml({
      url: "https://www.instagram.com/nasa/",
      html: html({
        title: "NASA (@nasa) • Instagram photos and videos",
        type: "profile",
        description:
          "81M Followers, 72 Following, 4,599 Posts - See Instagram photos and videos from NASA (@nasa)",
        image: "https://cdn.example/avatar.jpg",
        username: "nasa",
      }),
    });

    expect(profile).toMatchObject({
      source: "instagram",
      platform: "Instagram",
      name: "NASA",
      handle: "nasa",
      avatarUrl: "https://cdn.example/avatar.jpg",
      followers: 81_000_000,
      following: 72,
      posts: 4599,
    });
    expect(profile?.description).toBeUndefined();
  });

  it("prefers JSON-LD avatars and counts on profile pages whose og image is generic", () => {
    const profile = parseProfileHtml({
      url: "https://www.pinterest.com/pinterest/",
      html: html({
        title: "Pinterest (pinterest) - Profile | Pinterest",
        type: "profile",
        image: "https://cdn.example/generic.png",
        jsonLd: {
          "@type": "ProfilePage",
          mainEntity: {
            "@type": "Person",
            name: "Pinterest",
            alternateName: "pinterest",
            description: "Ideas worth saving.",
            image: { contentUrl: "https://cdn.example/pinterest-avatar.png" },
            interactionStatistic: {
              interactionType: { "@type": "FollowAction" },
              userInteractionCount: "15000000",
            },
          },
        },
      }),
    });

    expect(profile).toMatchObject({
      source: "pinterest",
      name: "Pinterest",
      handle: "pinterest",
      description: "Ideas worth saving.",
      avatarUrl: "https://cdn.example/pinterest-avatar.png",
      followers: 15_000_000,
    });
  });

  it("does not repeat one ProfilePage follow count as a following count", () => {
    const profile = parseProfileHtml({
      url: "https://profiles.example.com/mira",
      html: html({
        title: "Mira Solis",
        jsonLd: {
          "@type": "ProfilePage",
          name: "Mira Solis",
          interactionStatistic: {
            interactionType: { "@type": "FollowAction" },
            userInteractionCount: 120,
          },
        },
      }),
    });

    expect(profile).toMatchObject({ followers: 120 });
    expect(profile?.following).toBeUndefined();
  });

  it("uses Tumblr's public avatar endpoint because profile og images are empty", () => {
    const profile = parseProfileHtml({
      url: "https://www.tumblr.com/staff",
      html: html({
        title: "@staff",
        type: "profile",
        username: "staff",
      }),
    });

    expect(profile).toMatchObject({
      source: "tumblr",
      handle: "staff",
      avatarUrl: "https://api.tumblr.com/v2/blog/staff/avatar/512",
    });
  });

  it("detects og profile pages outside the supported source URL shapes", () => {
    const profile = parseProfileHtml({
      url: "https://profiles.example.com/mira",
      html: html({
        title: "Mira Solis",
        type: "profile",
        description: "Designer and photographer.",
        image: "https://cdn.example/mira.jpg",
      }),
    });

    expect(profile).toMatchObject({
      source: "web",
      platform: "profiles.example.com",
      name: "Mira Solis",
      description: "Designer and photographer.",
      avatarUrl: "https://cdn.example/mira.jpg",
    });
  });

  it.each([
    {
      url: "https://x.com/vercel",
      title: "Vercel (@vercel) / X",
      image: "https://cdn.example/vercel.jpg",
      expected: {
        source: "twitter",
        platform: "Twitter",
        name: "Vercel",
        handle: "vercel",
        avatarUrl: "https://cdn.example/vercel.jpg",
      },
    },
    {
      url: "https://www.youtube.com/@mkbhd",
      title: "Marques Brownlee",
      image: "https://cdn.example/mkbhd.jpg",
      expected: {
        source: "youtube",
        name: "Marques Brownlee",
        handle: "mkbhd",
        avatarUrl: "https://cdn.example/mkbhd.jpg",
      },
    },
    {
      url: "https://www.are.na/uma-roy",
      title: "Uma Roy | Are.na",
      image: "https://cdn.example/uma.jpg",
      expected: {
        source: "arena",
        name: "Uma Roy",
        handle: "uma-roy",
        avatarUrl: "https://cdn.example/uma.jpg",
      },
    },
    {
      url: "https://cosmos.so/raphaelsalaja",
      title: "Raphael Salaja (@raphaelsalaja) | Cosmos",
      image: "https://cdn.example/raphael.jpg",
      expected: {
        source: "cosmos",
        name: "Raphael Salaja",
        handle: "raphaelsalaja",
        avatarUrl: "https://cdn.example/raphael.jpg",
      },
    },
  ])(
    "parses $expected.source og identity",
    ({ url, title, image, expected }) => {
      expect(
        parseProfileHtml({
          url,
          html: html({ title, type: "profile", image }),
        }),
      ).toMatchObject(expected);
    },
  );

  it("parses Threads counts and keeps only the bio as the description", () => {
    const profile = parseProfileHtml({
      url: "https://www.threads.net/@zuck",
      html: html({
        title: "Mark Zuckerberg (@zuck) • Threads, Say more",
        description:
          "4.1M Followers • 512 Threads • Building the future. See the latest conversations with @zuck.",
        image: "https://cdn.example/zuck.jpg",
      }),
    });

    expect(profile).toMatchObject({
      source: "threads",
      name: "Mark Zuckerberg",
      handle: "zuck",
      description: "Building the future.",
      avatarUrl: "https://cdn.example/zuck.jpg",
      followers: 4_100_000,
      posts: 512,
    });
  });

  it("does not take a Dribbble shot preview in og:image for the avatar", () => {
    const profile = parseProfileHtml({
      url: "https://dribbble.com/ramotion",
      html: html({
        title: "Ramotion | Dribbble",
        image: "https://cdn.example/shot.png",
      }),
    });

    expect(profile).toMatchObject({
      source: "dribbble",
      name: "Ramotion",
      handle: "ramotion",
    });
    expect(profile?.avatarUrl).toBeUndefined();
  });

  it("never names a profile after its platform from a login-wall title", () => {
    const profile = parseProfileHtml({
      url: "https://www.instagram.com/nasa/",
      html: html({ title: "Instagram" }),
    });

    expect(profile).toMatchObject({ source: "instagram", handle: "nasa" });
    expect(profile?.name).toBeUndefined();
  });

  it("rejects ordinary pages without profile metadata", () => {
    expect(
      parseProfileHtml({
        url: "https://example.com/article",
        html: html({ title: "An article", type: "article" }),
      }),
    ).toBeNull();
  });
});
