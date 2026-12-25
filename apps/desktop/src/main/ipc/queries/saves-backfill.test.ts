import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { saves } from "@pond/schema/db";
import type { NewSave, SaveFile } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDb, getDb } from "../../db";
import { encodeBlurhash } from "../../lib/blurhash";
import { extractPalette } from "../../lib/palette";
import { encodePhash } from "../../lib/phash";
import { invalidatePaths, resolvePaths, saveFile } from "../../paths";
import { savesMutationQueries } from "./saves-mutation";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

const IMAGE: SaveFile = {
  path: "image-1.png",
  kind: "image",
  mimeType: "image/png",
  sha256: "0",
  size: 1,
};

/** An image Save with text and vectors, which neither command works from. */
async function addImage(id: string, patch: Partial<NewSave> = {}) {
  const path = saveFile(id, IMAGE.path);
  mkdirSync(dirname(path), { recursive: true });
  await sharp({
    create: { width: 48, height: 32, channels: 3, background: "#c03020" },
  })
    .png()
    .toFile(path);
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      status: "complete",
      mediaType: "image",
      files: [IMAGE],
      notes: `Notes for ${id}`,
      rawJson: {
        capture: { id, source: "local", url: `pond:local/${id}`, media: [] },
        extractorId: "test",
        extractedAt: "2026-11-16T00:00:00.000Z",
      },
      embedding: [0.25, 0.5],
      clipEmbedding: [0.75, 1],
      ...patch,
    })
    .run();
  return path;
}

async function readSave(id: string) {
  const db = await getDb();
  const row = db.select().from(saves).where(eq(saves.id, id)).get();
  if (!row) throw new Error(`${id} is missing`);
  return row;
}

/** Runs a backfill and returns the columns of its one query for every Save. */
async function backfill(
  command: "saves.backfillColors" | "saves.backfillMetadata",
) {
  const prepare = vi.spyOn((await getDb()).$raw, "prepare");
  const result = await savesMutationQueries[command]();
  const reads = prepare.mock.calls.flatMap(
    ([sql]) => /^select (.*) from "saves"$/.exec(sql)?.[1] ?? [],
  );
  expect(reads).toHaveLength(1);
  return { result, columns: reads[0]?.replaceAll('"', "").split(", ") };
}

describe.skipIf(!nativeSqliteAvailable())("maintenance backfills", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-backfill-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("fills missing colors and hashes, and nothing else", async () => {
    const path = await addImage("missing");
    await addImage("done", {
      dominantColors: ["#112233"],
      blurhash: "kept",
      phash: "kept",
    });
    const missing = await readSave("missing");
    const done = await readSave("done");

    const { result, columns } = await backfill("saves.backfillColors");

    expect(result).toEqual({ ok: true, updated: 1 });
    expect(await readSave("missing")).toEqual({
      ...missing,
      dominantColors: await extractPalette(path),
      blurhash: await encodeBlurhash(path),
      phash: await encodePhash(path),
    });
    expect(await readSave("done")).toEqual(done);
    expect(columns).toEqual([
      "id",
      "files",
      "cover_index",
      "media_type",
      "dominant_colors",
      "blurhash",
      "phash",
    ]);
  });

  it("fills missing media details, and nothing else", async () => {
    await addImage("missing");
    await addImage("done", { metadataVersion: 1, width: 7 });
    await addImage("text", {
      mediaType: "text",
      files: [
        {
          ...IMAGE,
          path: "note.md",
          kind: "document",
          mimeType: "text/markdown",
        },
      ],
    });
    const missing = await readSave("missing");
    const untouched = [await readSave("done"), await readSave("text")];

    const { result, columns } = await backfill("saves.backfillMetadata");

    expect(result).toEqual({ ok: true, updated: 1 });
    expect(await readSave("missing")).toEqual({
      ...missing,
      width: 48,
      height: 32,
      container: "png",
      colorSpace: "srgb",
      metadataVersion: 1,
    });
    expect([await readSave("done"), await readSave("text")]).toEqual(untouched);
    expect(columns).toEqual(["id", "files", "metadata_version"]);
  });
});
