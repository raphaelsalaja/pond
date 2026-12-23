import { describe, expect, it } from "vitest";
import {
  IMAGE,
  postDocument,
  savedLink,
  savedPost,
  savedReply,
} from "./fixture";
import { inPageFacebookNormalize } from "./normalize";

const norm = inPageFacebookNormalize();
const POST = "1234567890123456";

function read(...documents: Parameters<typeof norm.savedPage>[0]) {
  return norm.savedPage(documents);
}

describe("Facebook saves", () => {
  it("keys a save by its numeric id, since its pfbid changes over time", () => {
    const { entries } = read(savedPost(POST));
    expect(entries).toEqual([
      {
        sourceId: POST,
        url: `https://www.facebook.com/studio/posts/${POST}`,
        listKinds: ["saved"],
        title: `Poster ${POST}`,
        description: `Poster ${POST}\nPrinted in two colors.`,
        author: "Studio",
        mediaUrl: IMAGE,
        mediaUrls: [{ url: IMAGE, type: "image" }],
        mediaType: "image",
      },
    ]);
  });

  it("saves the post that shared a link", () => {
    const { entries } = read(savedLink(POST));
    expect(entries).toMatchObject([
      {
        sourceId: POST,
        url: `https://www.facebook.com/groups/type/posts/${POST}/`,
        title: "An essay",
      },
    ]);
  });

  it("counts a save that isn't a Facebook post without importing it", () => {
    const listing = {
      savable: { url: "https://www.facebook.com/marketplace/item/123456/" },
    };
    expect(read(listing)).toMatchObject({ entries: [], count: 1 });
  });

  it("reads every line of a streamed reply", () => {
    const reply = `for (;;);${savedReply([savedPost(POST)], "next")}\n{"cut`;
    const page = norm.savedPage(norm.parseReply(reply));
    expect(page.entries).toHaveLength(1);
    expect(page.info).toEqual({ endCursor: "next", hasNext: true });
  });

  it.each([
    [
      "https://www.facebook.com/permalink.php?story_fbid=1234567890&id=100001&__cft__=x",
      "https://www.facebook.com/permalink.php?story_fbid=1234567890&id=100001",
    ],
    [
      "/photo/?fbid=1234567890&set=a.1",
      "https://www.facebook.com/photo/?fbid=1234567890",
    ],
    [
      "https://m.facebook.com/reel/1234567890/?s=saved",
      "https://www.facebook.com/reel/1234567890/",
    ],
  ])("strips tracking from %s", (from, to) => {
    expect(norm.postRef(from)).toEqual({ id: "1234567890", url: to });
  });

  it.each([
    "https://www.facebook.com/studio",
    "https://notfacebook.com/reel/1234567890",
    "https://www.facebook.com/marketplace/item/1234567890/",
  ])("doesn't read %s as a post", (url) => {
    expect(norm.postRef(url)).toBeNull();
  });
});

describe("a Facebook post page", () => {
  it("reads the post and leaves out its comments", () => {
    const page = norm.postPage(
      [postDocument("999999"), postDocument(POST)],
      POST,
    );
    expect(page).toEqual({
      title: "Two color poster",
      description: "Two color poster\nPrinted last week.",
      author: "Studio",
      mediaUrls: [
        { url: "https://scontent.xx.fbcdn.net/v/11.jpg", type: "image" },
        { url: "https://scontent.xx.fbcdn.net/v/12.jpg", type: "image" },
      ],
      meta: {
        authorName: "Studio",
        authorUrl: "https://www.facebook.com/studio",
        authorAvatar: IMAGE,
        publishedAt: "2025-10-09T08:53:20.000Z",
      },
    });
  });

  it("reads the reel you opened, not the ones that play next", () => {
    const reel = (id: string) => ({
      __typename: "Video",
      id,
      browser_native_hd_url: `https://video.xx.fbcdn.net/${id}.mp4`,
      preferred_thumbnail: { image: { uri: IMAGE } },
      creation_story: { message: { text: `Reel ${id}` } },
    });
    expect(norm.postPage([reel("111111"), reel(POST)], POST)).toMatchObject({
      title: `Reel ${POST}`,
      mediaUrls: [
        {
          url: `https://video.xx.fbcdn.net/${POST}.mp4`,
          type: "video",
          poster: IMAGE,
        },
      ],
    });
  });

  it("reads nothing when the page holds only other posts", () => {
    expect(norm.postPage([postDocument("999999")], POST)).toBeNull();
  });
});
