import { RENDER_TEXT_COVER_VERSION } from "@shared/text-card";
import { describe, expect, it } from "vitest";
import { discardTextCover, runRenderTextCover } from "./render-text-cover";
import type {
  RenderTextCoverRuntime,
  TextCoverSave,
} from "./render-text-cover";

const save: TextCoverSave = {
  id: "save-1",
  source: "web",
  sourceId: "https://example.com/notes",
  url: "https://example.com/notes",
  title: "Notes",
  description: "A short page",
  mediaType: null,
  files: [],
  rawJson: null,
};

type SearchCard = Parameters<RenderTextCoverRuntime["renderSearchCard"]>[0];
type ProfileCard = Parameters<RenderTextCoverRuntime["renderProfileCard"]>[0];

function setup({
  stored = save,
  cardMisses = false,
  inlineAvatarMisses = false,
}: {
  stored?: TextCoverSave;
  cardMisses?: boolean;
  inlineAvatarMisses?: boolean;
} = {}) {
  const searchCards: Array<[SearchCard, "light" | "dark"]> = [];
  const profileCards: Array<[ProfileCard, "light" | "dark"]> = [];
  const calls = { cards: 0, persists: 0, searchCards, profileCards };
  const runtime: RenderTextCoverRuntime = {
    readSave: async () => stored,
    persistSave: async () => {
      calls.persists += 1;
      return null;
    },
    renderCard: async () => {
      calls.cards += 1;
      return cardMisses
        ? null
        : { bytes: Buffer.from("png"), width: 550, height: 1400 };
    },
    renderSearchCard: async (search, scheme) => {
      calls.searchCards.push([search, scheme]);
      return { bytes: Buffer.from("png"), width: 550, height: 288 };
    },
    renderProfileCard: async (profile, scheme) => {
      calls.profileCards.push([profile, scheme]);
      return { bytes: Buffer.from("png"), width: 550, height: 288 };
    },
    inlineAvatar: async () =>
      inlineAvatarMisses ? null : "data:image/jpeg;base64,inlined",
  };
  return { runtime, calls };
}

describe("runRenderTextCover", () => {
  it("serves the pipeline and the visible card from one render", async () => {
    const { runtime, calls } = setup();

    const [pipeline, card] = await Promise.all([
      runRenderTextCover("save-1", {}, runtime),
      runRenderTextCover("save-1", {}, runtime),
    ]);

    expect(pipeline).toBe(2);
    expect(card).toBe(2);
    /** One light card and one dark card, not two of each. */
    expect(calls.cards).toBe(2);
    /** Two cover files plus the version stamp. */
    expect(calls.persists).toBe(3);
  });

  it("never writes a cover from text read before it was discarded", async () => {
    const { runtime, calls } = setup();
    const held = Promise.withResolvers<void>();
    const renderCard = runtime.renderCard;
    runtime.renderCard = async (...args) => {
      await held.promise;
      return renderCard(...args);
    };

    /** The editor's render reads the text, then a lock lands while it draws. */
    const stale = runRenderTextCover("save-1", { force: true }, runtime);
    await Promise.resolve();
    const discarded = discardTextCover("save-1");
    held.resolve();
    await discarded;

    expect(await stale).toBe(0);
    expect(calls.persists).toBe(0);
    /** The next render reads the row again instead of joining the old one. */
    expect(await runRenderTextCover("save-1", { force: true }, runtime)).toBe(
      2,
    );
  });

  it("draws a locked Note's cover from its title alone", async () => {
    const texts: Array<string> = [];
    const { runtime } = setup({
      stored: {
        ...save,
        source: "local",
        mediaType: "text",
        description: "marmalade-sextant",
        files: [
          {
            kind: "locked_note",
            path: "note.locked.json",
            sha256: "sealed",
            size: 1,
          },
        ],
      },
    });
    runtime.renderCard = async (body) => {
      texts.push(JSON.stringify(body));
      return { bytes: Buffer.from("png"), width: 550, height: 1400 };
    };

    await runRenderTextCover("save-1", { force: true }, runtime);

    expect(texts.length).toBe(2);
    expect(texts.join()).not.toContain("marmalade-sextant");
  });

  it("renders again once the first attempt has finished", async () => {
    const { runtime, calls } = setup();

    await runRenderTextCover("save-1", {}, runtime);
    await runRenderTextCover("save-1", {}, runtime);

    expect(calls.cards).toBe(4);
  });

  it("skips a save that already has visual media", async () => {
    const { runtime, calls } = setup({
      stored: {
        ...save,
        files: [{ kind: "image", path: "cover.jpg", sha256: "", size: 1 }],
      },
    });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(0);
    expect(calls.cards).toBe(0);
  });

  it("draws a search card for a search results page without a description", async () => {
    const url = "https://www.google.com/search?q=malaga";
    const { runtime, calls } = setup({
      stored: {
        ...save,
        url,
        title: "malaga",
        description: null,
        files: [{ kind: "source_icon", path: "icon.png", sha256: "", size: 1 }],
        rawJson: {
          capture: {
            id: url,
            source: "web",
            url,
            media: [],
            extras: { search: { engine: "Google Search", query: "malaga" } },
          },
          extractorId: "web",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      },
    });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(2);
    expect(calls.cards).toBe(0);
    expect(calls.searchCards).toContainEqual([
      expect.objectContaining({ engine: "Google Search", query: "malaga" }),
      "light",
    ]);
    expect(calls.searchCards).toContainEqual([
      expect.objectContaining({ engine: "Google Search", query: "malaga" }),
      "dark",
    ]);
  });

  it("draws a profile card even when the avatar is already stored as visual media", async () => {
    const url = "https://x.com/vercel";
    const { runtime, calls } = setup({
      stored: {
        ...save,
        source: "twitter",
        sourceId: "profile:vercel",
        url,
        title: "Vercel",
        description: null,
        mediaType: "image",
        files: [{ kind: "image", path: "avatar.jpg", sha256: "", size: 1 }],
        rawJson: {
          capture: {
            id: url,
            source: "twitter",
            url,
            media: [{ url: "https://cdn.example/vercel.jpg", type: "image" }],
            author: {
              name: "Vercel",
              handle: "vercel",
              avatarUrl: "https://cdn.example/vercel.jpg",
              verified: true,
            },
            extras: {
              publisher: "X",
              profile: { followers: 345_000, posts: 12_000 },
            },
          },
          extractorId: "twitter",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      },
    });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(2);
    expect(calls.cards).toBe(0);
    expect(calls.profileCards).toContainEqual([
      expect.objectContaining({
        platform: "X",
        name: "Vercel",
        handle: "vercel",
        followers: 345_000,
        avatarUrl: "data:image/jpeg;base64,inlined",
      }),
      "light",
    ]);
    expect(calls.profileCards).toContainEqual([
      expect.objectContaining({ platform: "X" }),
      "dark",
    ]);
  });

  it("drops the avatar to the monogram when the image cannot be inlined", async () => {
    const url = "https://x.com/vercel";
    const { runtime, calls } = setup({
      inlineAvatarMisses: true,
      stored: {
        ...save,
        source: "twitter",
        sourceId: "profile:vercel",
        url,
        title: "Vercel",
        rawJson: {
          capture: {
            id: url,
            source: "twitter",
            url,
            media: [],
            author: {
              name: "Vercel",
              handle: "vercel",
              avatarUrl: "https://cdn.example/vercel.jpg",
            },
            extras: { publisher: "X", profile: { followers: 100 } },
          },
          extractorId: "twitter",
          extractedAt: "2026-11-22T00:00:00.000Z",
        },
      },
    });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(2);
    expect(calls.profileCards).toContainEqual([
      expect.objectContaining({ avatarUrl: undefined }),
      "light",
    ]);
  });

  it("re-renders a current cover when refresh forces it", async () => {
    const stored: TextCoverSave = {
      ...save,
      files: [
        { kind: "thumbnail", path: "thumbnail.png", sha256: "", size: 1 },
        {
          kind: "thumbnail_dark",
          path: "thumbnail-dark.png",
          sha256: "",
          size: 1,
        },
      ],
      rawJson: {
        capture: {
          id: save.url,
          source: "web",
          url: save.url,
          media: [],
        },
        extractorId: "web",
        extractedAt: "2026-11-22T00:00:00.000Z",
        renderTextCoverVersion: RENDER_TEXT_COVER_VERSION,
      },
    };
    const { runtime, calls } = setup({ stored });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(0);
    await expect(
      runRenderTextCover("save-1", { force: true }, runtime),
    ).resolves.toBe(2);
    expect(calls.cards).toBe(2);
  });

  it("keeps the save when the card cannot be captured", async () => {
    const { runtime, calls } = setup({ cardMisses: true });

    await expect(runRenderTextCover("save-1", {}, runtime)).resolves.toBe(0);
    expect(calls.persists).toBe(0);
  });
});
