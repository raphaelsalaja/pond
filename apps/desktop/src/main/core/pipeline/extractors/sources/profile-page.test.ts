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
        title: "NASA (&#064;nasa) &#x2022; Instagram photos and videos",
        type: "profile",
        description:
          "104M Followers, 95 Following, 5,037 Posts - See Instagram photos and videos from NASA (&#064;nasa)",
        image: "https://cdn.example/avatar.jpg?size=150&amp;cache=1",
        username: "nasa",
      }),
    });

    expect(profile).toMatchObject({
      source: "instagram",
      platform: "Instagram",
      name: "NASA",
      handle: "nasa",
      avatarUrl: "https://cdn.example/avatar.jpg?size=150&cache=1",
      followers: 104_000_000,
      following: 95,
      posts: 5037,
    });
    expect(profile?.description).toBeUndefined();
  });

  it("prefers JSON-LD avatars and counts on profile pages whose og image is generic", () => {
    const profile = parseProfileHtml({
      url: "https://www.pinterest.com/pinterest/",
      html: html({
        title: "Pinterest (pinterest) - Profile | Pinterest",
        type: "profile",
        description: "Pinterest | Find your reason to go offline. 📌",
        image: "https://s.pinimg.com/images/default_open_graph_1200.png",
        jsonLd: {
          "@type": "ProfilePage",
          mainEntity: {
            "@type": "Person",
            name: "Pinterest",
            alternateName: "pinterest",
            description: "Find your reason to go offline. 📌",
            image: {
              "@type": "ImageObject",
              contentUrl: "https://cdn.example/pinterest-avatar.png",
            },
            interactionStatistic: {
              "@type": "InteractionCounter",
              interactionType: { "@type": "https://schema.org/FollowAction" },
              userInteractionCount: 6_273_746,
            },
          },
        },
      }),
    });

    expect(profile).toMatchObject({
      source: "pinterest",
      name: "Pinterest",
      handle: "pinterest",
      description: "Find your reason to go offline. 📌",
      avatarUrl: "https://cdn.example/pinterest-avatar.png",
      followers: 6_273_746,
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
      url: "https://x.com/NASA",
      title: "NASA (@NASA) on X",
      type: "profile",
      username: "NASA",
      description: "Making the seemingly impossible, possible. ✨",
      image:
        "https://pbs.twimg.com/profile_images/1321163587679784960/0ZxKlEKB_400x400.jpg",
      expected: {
        source: "twitter",
        platform: "Twitter",
        name: "NASA",
        handle: "NASA",
        description: "Making the seemingly impossible, possible. ✨",
        avatarUrl:
          "https://pbs.twimg.com/profile_images/1321163587679784960/0ZxKlEKB_400x400.jpg",
      },
    },
    {
      url: "https://www.youtube.com/@NASA",
      title: "NASA",
      type: "profile",
      description:
        "NASA's mission is to pioneer the future in space exploration, scientific discovery, and aeronautics research.",
      image:
        "https://yt3.googleusercontent.com/example-avatar=s900-c-k-c0x00ffffff-no-rj",
      jsonLd: {
        "@type": "ProfilePage",
        mainEntity: {
          "@type": "Person",
          name: "NASA",
          alternateName: "@NASA",
          image:
            "https://yt3.googleusercontent.com/example-avatar=s88-c-k-c0x00ffffff-no-rj",
          interactionStatistic: [
            {
              "@type": "InteractionCounter",
              interactionType: { "@type": "FollowAction" },
              userInteractionCount: "15100000",
            },
          ],
        },
      },
      expected: {
        source: "youtube",
        name: "NASA",
        handle: "NASA",
        avatarUrl:
          "https://yt3.googleusercontent.com/example-avatar=s88-c-k-c0x00ffffff-no-rj",
        followers: 15_100_000,
      },
    },
    {
      url: "https://www.are.na/cab",
      title: "Charles Broskoski | Are.na",
      type: "website",
      description:
        "One of the many Are.na co-founders 🎩 http://charlesbroskoski.com",
      image:
        "https://static.avatars.are.na/15/large_f91bdac52d14ef988c9818884d6865db.jpg?1616377630",
      jsonLd: {
        "@type": "ProfilePage",
        mainEntity: {
          "@type": "Person",
          name: "Charles Broskoski",
          description:
            "One of the many Are.na co-founders 🎩\nhttp://charlesbroskoski.com",
          image:
            "https://static.avatars.are.na/15/large_f91bdac52d14ef988c9818884d6865db.jpg?1616377630",
        },
      },
      expected: {
        source: "arena",
        name: "Charles Broskoski",
        handle: "cab",
        avatarUrl:
          "https://static.avatars.are.na/15/large_f91bdac52d14ef988c9818884d6865db.jpg?1616377630",
      },
    },
    {
      url: "https://cosmos.so/raphaelsalaja",
      title: "Raphael Salaja (@raphaelsalaja)",
      description:
        "Raphael Salaja (@raphaelsalaja) on Cosmos · i like nice things · 578 elements",
      image:
        "https://cdn.cosmos.so/63e95624-1afd-4a82-bf10-eb8839ad90fd?format=webp&amp;w=220&amp;h=220&amp;fit=cover",
      jsonLd: {
        "@type": "ProfilePage",
        mainEntity: {
          "@type": "Person",
          name: "Raphael Salaja",
          alternateName: "raphaelsalaja",
          image:
            "https://cdn.cosmos.so/63e95624-1afd-4a82-bf10-eb8839ad90fd?format=webp&w=80",
        },
      },
      expected: {
        source: "cosmos",
        name: "Raphael Salaja",
        handle: "raphaelsalaja",
        avatarUrl:
          "https://cdn.cosmos.so/63e95624-1afd-4a82-bf10-eb8839ad90fd?format=webp&w=80",
      },
    },
  ])(
    "parses real $expected.source metadata",
    ({ url, title, type, username, description, image, jsonLd, expected }) => {
      expect(
        parseProfileHtml({
          url,
          html: html({ title, type, username, description, image, jsonLd }),
        }),
      ).toMatchObject(expected);
    },
  );

  it("parses Threads counts and keeps only the bio as the description", () => {
    const profile = parseProfileHtml({
      url: "https://www.threads.net/@zuck",
      html: html({
        title: "Mark Zuckerberg (&#064;zuck) &#x2022; Threads, Say more",
        description:
          "5.8M Followers &#x2022; 180 Threads &#x2022; Mostly superintelligence and MMA takes. See the latest conversations with &#064;zuck.",
        image: "https://cdn.example/zuck.jpg?cache=1&amp;size=640",
      }),
    });

    expect(profile).toMatchObject({
      source: "threads",
      name: "Mark Zuckerberg",
      handle: "zuck",
      description: "Mostly superintelligence and MMA takes.",
      avatarUrl: "https://cdn.example/zuck.jpg?cache=1&size=640",
      followers: 5_800_000,
      posts: 180,
    });
  });

  it("prefers Dribbble's JSON-LD avatar over the shot preview in og:image", () => {
    const profile = parseProfileHtml({
      url: "https://dribbble.com/ramotion",
      html: html({
        title: "Ramotion",
        type: "video.other",
        image: "https://cdn.example/shot-preview.png",
        jsonLd: {
          "@graph": [
            {
              "@type": "ProfilePage",
              name: "Ramotion",
              description: "Digital product and brand agency",
              mainEntity: {
                "@type": "Person",
                name: "Ramotion",
                description: "Digital product and brand agency",
                image: "https://cdn.example/ramotion-avatar.png",
              },
              interactionStatistic: [
                {
                  "@type": "InteractionCounter",
                  interactionType: "https://schema.org/FollowAction",
                  userInteractionCount: 181_551,
                },
                {
                  "@type": "InteractionCounter",
                  interactionType: "https://schema.org/FollowAction",
                  userInteractionCount: 53,
                },
              ],
            },
          ],
        },
      }),
    });

    expect(profile).toMatchObject({
      source: "dribbble",
      name: "Ramotion",
      handle: "ramotion",
      description: "Digital product and brand agency",
      avatarUrl: "https://cdn.example/ramotion-avatar.png",
      followers: 181_551,
    });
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
