import { saves } from "@pond/schema/db";
import type { SaveFile } from "@pond/schema/db";
import type { RawJson } from "@pond/schema/raw";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { wrapSqlite } from "../../database/client";
import { initializePondSchema } from "../../db";
import { withRawSlim } from "../../lib/raw-slim";
import { startProfileCardBackfill } from "./profile-card-backfill";

function nativeSqliteAvailable(): boolean {
  try {
    const probe = new Database(":memory:");
    probe.close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

function profileRaw(version: number): RawJson {
  return {
    extractorId: "instagram",
    extractedAt: "2026-12-02T00:00:00.000Z",
    renderTextCoverVersion: version,
    capture: {
      id: "nasa",
      source: "instagram",
      url: "https://www.instagram.com/nasa/",
      media: [],
      author: {
        name: "NASA",
        handle: "nasa",
        avatarUrl: "https://cdn.example/nasa.jpg",
      },
      extras: { profile: { followers: 104_000_000, posts: 5037 } },
    },
  };
}

function file(kind: string, path: string): SaveFile {
  return { kind, path, sha256: "abc", size: 10 };
}

const CARD = [
  file("thumbnail", "thumbnail.png"),
  file("thumbnail_dark", "thumbnail-dark.png"),
];
const AVATAR = file("avatar", "avatar.jpg");

const databases: Array<Database.Database> = [];

afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});

function setup() {
  const sqlite = new Database(":memory:");
  databases.push(sqlite);
  initializePondSchema(sqlite, () => false);
  const db = wrapSqlite(sqlite);
  const rendered: Array<string> = [];
  const runtime = {
    getDb: async () => db,
    renderCover: async (id: string) => {
      rendered.push(id);
      return 2;
    },
  };
  const insert = (id: string, rawJson: RawJson, files: Array<SaveFile>) => {
    db.insert(saves)
      .values(
        withRawSlim({
          id,
          source: "instagram" as const,
          sourceId: id,
          url: `https://www.instagram.com/${id}/`,
          status: "complete" as const,
          rawJson,
          files,
        }),
      )
      .run();
  };
  return { insert, runtime, rendered };
}

describe.skipIf(!nativeSqliteAvailable())("startProfileCardBackfill", () => {
  it("re-renders profile cards drawn by an older version", async () => {
    const { insert, runtime, rendered } = setup();
    insert("old", profileRaw(3), [...CARD, AVATAR]);
    insert("current", profileRaw(4), [...CARD, AVATAR]);

    await expect(startProfileCardBackfill(runtime)).resolves.toEqual({
      ok: true,
      rendered: 1,
    });
    expect(rendered).toEqual(["old"]);
  });

  it("leaves Saves that aren't profiles alone", async () => {
    const { insert, runtime, rendered } = setup();
    const post = profileRaw(3);
    post.capture.extras = {};
    insert("post", post, [...CARD, AVATAR]);

    await startProfileCardBackfill(runtime);

    expect(rendered).toEqual([]);
  });

  it("keeps a thumbnail the person set", async () => {
    const { insert, runtime, rendered } = setup();
    insert("custom", profileRaw(3), [
      file("thumbnail", "thumbnail.webp"),
      AVATAR,
    ]);

    await startProfileCardBackfill(runtime);

    expect(rendered).toEqual([]);
  });

  it("keeps a card whose avatar isn't on disk", async () => {
    const { insert, runtime, rendered } = setup();
    insert("no-avatar", profileRaw(3), CARD);

    await startProfileCardBackfill(runtime);

    expect(rendered).toEqual([]);
  });

  it("stops once its Library has closed, and renders no more cards", async () => {
    const { insert, runtime, rendered } = setup();
    insert("a", profileRaw(3), [...CARD, AVATAR]);
    insert("b", profileRaw(3), [...CARD, AVATAR]);
    const renderCover = async (id: string) => {
      /** The user opens another Library while the first card renders. */
      databases.at(-1)?.close();
      return runtime.renderCover(id);
    };

    await expect(
      startProfileCardBackfill({ ...runtime, renderCover }),
    ).resolves.toEqual({ ok: true, rendered: 1 });
    expect(rendered).toEqual(["a"]);
  });

  it("carries on after a card that fails to render", async () => {
    const { insert, runtime, rendered } = setup();
    insert("a", profileRaw(3), [...CARD, AVATAR]);
    insert("b", profileRaw(3), [...CARD, AVATAR]);
    const renderCover = async (id: string) => {
      if (id === "a") throw new Error("render crashed");
      return runtime.renderCover(id);
    };

    await startProfileCardBackfill({ ...runtime, renderCover });

    expect(rendered).toEqual(["b"]);
  });
});
