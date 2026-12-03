import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import type { Save } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../db";
import { withRawSlim } from "../lib/raw-slim";
import { invalidatePaths, resolvePaths, saveDir } from "../paths";
import { persistSave } from "./persist-save";
import { readSave } from "./pipeline/workers/apply";
import { finishInterruptedSplits } from "./split-save";
import { buildSlideRows, planSaveSplit } from "./split-save-plan";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron) throw error;
    return false;
  }
}

async function seedPost(id: string): Promise<Save> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "instagram",
      sourceId: id,
      url: `https://www.instagram.com/p/${id}/`,
      status: "complete",
    })
    .run();
  const post = await persistSave(
    id,
    {},
    {
      actorReason: "test",
      newFiles: ["one", "two", "three"].map((name) => ({
        kind: "image",
        filename: `${name}.png`,
        bytes: Buffer.from(`${id} ${name}`),
      })),
    },
  );
  if (!post) throw new Error("Expected a Save.");
  return post;
}

/** Stops where a crash would: the first slide holds its copy, the second has no files yet, and the post is whole. */
async function splitHalfway(post: Save): Promise<Array<string>> {
  const plan = planSaveSplit(post);
  if (!plan) throw new Error("Expected a plan.");
  const rows = buildSlideRows(
    post,
    plan,
    (
      (next = 0) =>
      () =>
        `${post.id}-slide-${++next}`
    )(),
  );
  const db = await getDb();
  for (const row of rows) db.insert(saves).values(withRawSlim(row)).run();
  const file = plan.slides[0]?.files[0];
  const first = rows[0]?.id;
  if (!file || !first) throw new Error("Expected a slide.");
  await persistSave(
    first,
    { status: "complete" },
    {
      actorReason: "test",
      newFiles: [
        {
          kind: file.kind,
          filename: file.path,
          sourcePath: join(saveDir(post.id), file.path),
        },
      ],
    },
  );
  return rows.flatMap((row) => (row.id ? [row.id] : []));
}

async function images(id: string): Promise<Array<string>> {
  const save = await readSave(id);
  return (save?.files ?? [])
    .filter((file) => file.kind === "image")
    .map((file) => file.path);
}

describe.skipIf(!nativeSqliteAvailable())("interrupted splits", () => {
  let directory = "";

  beforeEach(() => {
    directory = mkdtempSync(join(tmpdir(), "pond-split-recovery-"));
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(join(directory, "Split.pond"));
  });

  afterEach(() => {
    closeDb();
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("finishes a split so each image is in one Save", async () => {
    const post = await seedPost("post");
    const slides = await splitHalfway(post);

    await finishInterruptedSplits();

    expect(await images("post")).toEqual(["one.png"]);
    expect(await Promise.all(slides.map(images))).toEqual([
      ["two.png"],
      ["three.png"],
    ]);
    expect(
      (await Promise.all(slides.map(readSave))).map((slide) => slide?.status),
    ).toEqual(["complete", "complete"]);
    expect(existsSync(join(saveDir("post"), "two.png"))).toBe(false);
    const db = await getDb();
    expect(db.select({ id: saves.id }).from(saves).all()).toHaveLength(3);
  });

  it("leaves a post alone when it was never split or a slide is in Trash", async () => {
    await seedPost("whole");
    const [first] = await splitHalfway(await seedPost("trashed"));
    if (!first) throw new Error("Expected a slide.");
    const db = await getDb();
    db.update(saves)
      .set({ deletedAt: new Date() })
      .where(eq(saves.id, first))
      .run();

    await finishInterruptedSplits();

    expect(await images("whole")).toHaveLength(3);
    expect(await images("trashed")).toHaveLength(3);
  });
});
