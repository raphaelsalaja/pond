import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { saves } from "@pond/schema/db";
import Database from "better-sqlite3";
import { eq } from "drizzle-orm";
import { app } from "electron";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { closeDb, getDb } from "../../db";
import { invalidatePaths, resolvePaths, saveDir } from "../../paths";
import { addNoteFiles, writeNote } from "../note-file";
import { tokenizeNoteLinks } from "./capture";
import { EXCERPTS_DIR, excerptFilesDir } from "./format";
import {
  commentOnExcerpt,
  createExcerpt,
  deleteExcerpt,
  deleteExcerptComment,
  editExcerptComment,
  excerptView,
  extractedExcerpts,
  listExcerptViews,
  moveExcerptsToSource,
  undoExcerptChange,
  updateExcerptFromSource,
} from "./service";
import { exportExcerpts } from "./transfer";

function nativeSqliteAvailable(): boolean {
  try {
    new Database(":memory:").close();
    return true;
  } catch (error) {
    if (process.versions.electron || process.env.POND_REQUIRE_NATIVE === "1") {
      throw error;
    }
    return false;
  }
}

async function seedNote(id: string, markdown: string): Promise<void> {
  const db = await getDb();
  db.insert(saves)
    .values({
      id,
      source: "local",
      sourceId: id,
      url: `pond:local/${id}`,
      mediaType: "text",
      title: `Note ${id}`,
    })
    .run();
  await writeNote(id, { kind: "body", markdown });
}

describe.skipIf(!nativeSqliteAvailable())("Make Excerpt", () => {
  let directory = "";
  let library = "";
  let notes = 0;
  let id = "";

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-excerpt-capture-"));
    library = join(directory, "Files.pond");
    app.setPath("userData", directory);
    invalidatePaths();
    resolvePaths(library);
    await getDb();
  }, 30_000);

  beforeEach(() => {
    notes += 1;
    id = `note-${notes}`;
  });

  afterAll(() => {
    closeDb();
    invalidatePaths();
    try {
      rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      if (process.platform !== "win32") throw error;
    }
  });

  it("keeps the blocks as they read, finds them in the Note and leaves the Note alone", async () => {
    await seedNote(id, "# Findings\n\nIntro.\n\nThe effect held.\n\nOutro.");
    const before = readFileSync(join(saveDir(id), "note.md"), "utf8");

    const result = await createExcerpt({
      sourceId: id,
      markdown: "The effect held.",
      assets: [],
      hint: 0.6,
    });

    if (!result.ok) throw new Error(result.error);
    const { excerpt, state, sourceTitle } = result.excerpt;
    expect(state).toBe("intact");
    expect(sourceTitle).toBe(`Note ${id}`);
    expect(excerpt).toMatchObject({
      kind: "text",
      source: id,
      body: "The effect held.",
      actor: "user",
      selector: {
        quote: { exact: "The effect held." },
        heading: "Findings",
      },
    });
    expect(readFileSync(join(saveDir(id), "note.md"), "utf8")).toBe(before);
    expect(existsSync(join(library, EXCERPTS_DIR, `${excerpt.id}.md`))).toBe(
      true,
    );
    expect(
      (await listExcerptViews({ sourceId: id })).map((view) => view.excerpt.id),
    ).toEqual([excerpt.id]);
  });

  it("copies linked images into the Excerpt and links them there", async () => {
    await seedNote(id, "Before\n\n![chart](Chart%20One.png)\n\nAfter");
    const image = Buffer.from("chart bytes");
    await addNoteFiles(id, [{ bytes: image, filename: "Chart One.png" }]);

    const result = await createExcerpt({
      sourceId: id,
      markdown: "![chart](pond-extract-a-0)\n\nAfter",
      assets: [
        {
          token: "pond-extract-a-0",
          href: "Chart%20One.png",
          path: "Chart One.png",
        },
      ],
      hint: 0.5,
    });

    if (!result.ok) throw new Error(result.error);
    const { excerpt } = result.excerpt;
    const folder = join(library, EXCERPTS_DIR, excerptFilesDir(excerpt.id));
    const [name] = readdirSync(folder);
    expect(name).toBe("01-Chart-One.png");
    expect(readFileSync(join(folder, name ?? ""))).toEqual(image);
    expect(excerpt.body).toBe(
      `![chart](${excerptFilesDir(excerpt.id)}/01-Chart-One.png)\n\nAfter`,
    );
    expect(readFileSync(join(saveDir(id), "Chart One.png"))).toEqual(image);
  });

  it("makes nothing when the blocks aren't in the saved Note", async () => {
    await seedNote(id, "Only this.");

    const result = await createExcerpt({
      sourceId: id,
      markdown: "Words the file never got.",
      assets: [],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "Couldn't find these blocks in the saved Note. Try again.",
    });
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);
  });

  it("makes nothing from blocks with no words to find them by", async () => {
    await seedNote(id, "![pic](pic.png)");
    await addNoteFiles(id, [
      { bytes: Buffer.from("pic"), filename: "pic.png" },
    ]);

    const result = await createExcerpt({
      sourceId: id,
      markdown: "![pic](pond-extract-c-0)",
      assets: [{ token: "pond-extract-c-0", href: "pic.png", path: "pic.png" }],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "An Excerpt finds its passage by its words. Include some text.",
    });
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);
  });

  it("makes nothing from a Note in the Trash", async () => {
    await seedNote(id, "Trashed words.");
    const db = await getDb();
    db.update(saves)
      .set({ deletedAt: new Date() })
      .where(eq(saves.id, id))
      .run();

    const result = await createExcerpt({
      sourceId: id,
      markdown: "Trashed words.",
      assets: [],
      hint: 0,
    });

    expect(result).toEqual({
      ok: false,
      error: "This Note is no longer in the Library.",
    });
  });

  it("deletes an Excerpt with its images, and Undo puts both back once", async () => {
    await seedNote(id, "A picture.\n\n![pic](pic.png)");
    await addNoteFiles(id, [
      { bytes: Buffer.from("pic"), filename: "pic.png" },
    ]);
    const made = await createExcerpt({
      sourceId: id,
      markdown: "A picture.\n\n![pic](pond-extract-b-0)",
      assets: [{ token: "pond-extract-b-0", href: "pic.png", path: "pic.png" }],
      hint: 0,
    });
    if (!made.ok) throw new Error(made.error);
    const excerptId = made.excerpt.excerpt.id;
    const folder = join(library, EXCERPTS_DIR, excerptFilesDir(excerptId));

    const removed = await deleteExcerpt(excerptId);
    if (!removed.ok || !removed.token) throw new Error("not deleted");
    expect(existsSync(folder)).toBe(false);
    expect(await listExcerptViews({ sourceId: id })).toEqual([]);

    const restored = await undoExcerptChange(removed.token);
    expect(restored).toMatchObject({ ok: true });
    expect(readFileSync(join(folder, "01-pic.png"), "utf8")).toBe("pic");
    expect(await undoExcerptChange(removed.token)).toEqual({
      ok: false,
      error: "That Excerpt can't be put back now.",
    });
  });

  it("takes a reworded passage from its source, with its images, and Undo puts the old snapshot back", async () => {
    await seedNote(
      id,
      "Intro.\n\nThe effect held across every cohort.\n\nOutro.",
    );
    const made = await createExcerpt({
      sourceId: id,
      markdown: "The effect held across every cohort.",
      assets: [],
      hint: 0.3,
    });
    if (!made.ok) throw new Error(made.error);
    const excerptId = made.excerpt.excerpt.id;
    expect(await updateExcerptFromSource(excerptId)).toEqual({
      ok: false,
      error: "This Excerpt already matches its source.",
    });

    await addNoteFiles(id, [
      { bytes: Buffer.from("fig"), filename: "fig.png" },
    ]);
    await writeNote(id, {
      kind: "body",
      markdown:
        "Intro.\n\nThe effect held across nearly every cohort ![fig](fig.png).\n\nOutro.",
    });
    expect((await excerptView(excerptId))?.state).toBe("changed");

    const updated = await updateExcerptFromSource(excerptId);
    if (!updated.ok) throw new Error(updated.error);
    expect(updated.excerpt.state).toBe("intact");
    expect(updated.excerpt.excerpt.body).toBe(
      `The effect held across nearly every cohort ![fig](${excerptFilesDir(excerptId)}/01-fig.png).`,
    );
    expect(updated.excerpt.excerpt.capturedAt).toBe(
      made.excerpt.excerpt.capturedAt,
    );
    const folder = join(library, EXCERPTS_DIR, excerptFilesDir(excerptId));
    expect(readFileSync(join(folder, "01-fig.png"), "utf8")).toBe("fig");

    expect(await undoExcerptChange(updated.token)).toMatchObject({ ok: true });
    const back = await excerptView(excerptId);
    expect(back?.excerpt.body).toBe("The effect held across every cohort.");
    expect(back?.state).toBe("changed");
    expect(existsSync(folder)).toBe(false);
  });

  it("swaps a Note's own file links for tokens and leaves web links alone", () => {
    const tokenized = tokenizeNoteLinks(
      "See ![a](./Chart%20One.png), [spec](assets/spec.pdf) and [site](https://example.com).",
    );
    expect(tokenized.assets.map(({ href, path }) => ({ href, path }))).toEqual([
      { href: "assets/spec.pdf", path: "assets/spec.pdf" },
      { href: "./Chart%20One.png", path: "Chart One.png" },
    ]);
    let back = tokenized.markdown;
    for (const asset of tokenized.assets) {
      back = back.replace(asset.token, asset.href);
    }
    expect(back).toBe(
      "See ![a](./Chart%20One.png), [spec](assets/spec.pdf) and [site](https://example.com).",
    );
  });

  it("offers the Excerpts of extracted blocks to the new Note, moves them on request, and Undo moves them back", async () => {
    await seedNote(id, "Keep this.\n\nMove this passage.");
    const kept = await createExcerpt({
      sourceId: id,
      markdown: "Keep this.",
      assets: [],
      hint: 0,
    });
    const moving = await createExcerpt({
      sourceId: id,
      markdown: "Move this passage.",
      assets: [],
      hint: 0.5,
    });
    if (!kept.ok || !moving.ok) throw new Error("not made");
    const target = `${id}-extracted`;
    await seedNote(target, "Move this passage.");
    await writeNote(id, { kind: "body", markdown: "Keep this." });

    const offered = await extractedExcerpts(id, target);
    expect(offered).toEqual([moving.excerpt.excerpt.id]);

    const moved = await moveExcerptsToSource(offered, target);
    if (!moved.ok) throw new Error(moved.error);
    expect(moved.moved).toBe(1);
    const there = await excerptView(moving.excerpt.excerpt.id);
    expect(there).toMatchObject({
      state: "intact",
      sourceTitle: `Note ${target}`,
      excerpt: { source: target },
    });
    expect((await excerptView(kept.excerpt.excerpt.id))?.excerpt.source).toBe(
      id,
    );

    await undoExcerptChange(moved.token);
    expect((await excerptView(moving.excerpt.excerpt.id))?.excerpt.source).toBe(
      id,
    );
  });

  it("offers only the Excerpts whose passage left the source when an existing Note already quotes them", async () => {
    await seedNote(id, "Stays here.\n\nMoves away.");
    const staying = await createExcerpt({
      sourceId: id,
      markdown: "Stays here.",
      assets: [],
      hint: 0,
    });
    const moving = await createExcerpt({
      sourceId: id,
      markdown: "Moves away.",
      assets: [],
      hint: 0.5,
    });
    if (!staying.ok || !moving.ok) throw new Error("not made");
    const target = `${id}-appended`;
    await seedNote(target, "Stays here.\n\nMoves away.");
    await writeNote(id, { kind: "body", markdown: "Stays here." });

    expect(await extractedExcerpts(id, target)).toEqual([
      moving.excerpt.excerpt.id,
    ]);
  });

  it("exports the Excerpts of the chosen Saves, with their images, and no others", async () => {
    await seedNote(id, "Chosen words.\n\n![pic](pic.png)");
    await addNoteFiles(id, [
      { bytes: Buffer.from("pic"), filename: "pic.png" },
    ]);
    await seedNote(`${id}-other`, "Other words.");
    const chosen = await createExcerpt({
      sourceId: id,
      markdown: "Chosen words.\n\n![pic](pond-extract-e-0)",
      assets: [{ token: "pond-extract-e-0", href: "pic.png", path: "pic.png" }],
      hint: 0,
    });
    const other = await createExcerpt({
      sourceId: `${id}-other`,
      markdown: "Other words.",
      assets: [],
      hint: 0,
    });
    if (!chosen.ok || !other.ok) throw new Error("not made");
    const out = join(directory, `export-${id}`);

    const db = await getDb();
    expect(await exportExcerpts(db.$raw, library, [id], out)).toBe(1);

    const chosenId = chosen.excerpt.excerpt.id;
    expect(readdirSync(join(out, EXCERPTS_DIR)).toSorted()).toEqual([
      `${chosenId}.files`,
      `${chosenId}.md`,
    ]);
    expect(
      readFileSync(
        join(out, EXCERPTS_DIR, excerptFilesDir(chosenId), "01-pic.png"),
        "utf8",
      ),
    ).toBe("pic");
  });

  it("keeps comments on an Excerpt, pinned to a phrase, and Undo takes a change back", async () => {
    await seedNote(id, "The effect held across every cohort, said the lab.");
    const made = await createExcerpt({
      sourceId: id,
      markdown: "The effect held across every cohort, said the lab.",
      assets: [],
      hint: 0,
    });
    if (!made.ok) throw new Error(made.error);
    const excerptId = made.excerpt.excerpt.id;
    const pin = { exact: "every cohort", prefix: "", suffix: "" };

    expect(
      await commentOnExcerpt(excerptId, "Check", {
        exact: "no such words",
        prefix: "",
        suffix: "",
      }),
    ).toEqual({ ok: false, error: "That phrase isn't in this Excerpt now." });
    const pinned = await commentOnExcerpt(excerptId, "Which cohorts?", pin);
    const loose = await commentOnExcerpt(excerptId, "Cite this.", null);
    if (!pinned.ok || !loose.ok) throw new Error("no comment");
    const [first, second] = loose.excerpt.excerpt.comments;
    if (!first || !second) throw new Error("comments missing");
    expect(first).toMatchObject({ text: "Which cohorts?", quote: pin });

    const edited = await editExcerptComment(excerptId, second.id, "Cite it.");
    if (!edited.ok) throw new Error(edited.error);
    expect(edited.excerpt.excerpt.comments[1]?.text).toBe("Cite it.");
    await undoExcerptChange(edited.token);
    expect((await excerptView(excerptId))?.excerpt.comments[1]?.text).toBe(
      "Cite this.",
    );
  });

  it("unpins a comment once an update rewords its phrase, and deletes one comment on its own", async () => {
    await seedNote(id, "The effect held across every cohort, said the lab.");
    const made = await createExcerpt({
      sourceId: id,
      markdown: "The effect held across every cohort, said the lab.",
      assets: [],
      hint: 0,
    });
    if (!made.ok) throw new Error(made.error);
    const excerptId = made.excerpt.excerpt.id;
    const pinned = await commentOnExcerpt(excerptId, "Which cohorts?", {
      exact: "every cohort",
      prefix: "",
      suffix: "",
    });
    const loose = await commentOnExcerpt(excerptId, "Cite this.", null);
    if (!pinned.ok || !loose.ok) throw new Error("no comment");
    const [first] = loose.excerpt.excerpt.comments;
    if (!first) throw new Error("comments missing");

    await writeNote(id, {
      kind: "body",
      markdown: "The effect held across most groups, said the lab.",
    });
    const updated = await updateExcerptFromSource(excerptId);
    if (!updated.ok) throw new Error(updated.error);
    expect(
      updated.excerpt.excerpt.comments.map((comment) => [
        comment.text,
        comment.quote,
      ]),
    ).toEqual([
      ["Which cohorts?", null],
      ["Cite this.", null],
    ]);

    const removed = await deleteExcerptComment(excerptId, first.id);
    if (!removed.ok) throw new Error(removed.error);
    expect(removed.excerpt.excerpt.comments.map((c) => c.text)).toEqual([
      "Cite this.",
    ]);
    expect(
      (await listExcerptViews({ sourceId: id }))[0]?.excerpt.comments,
    ).toHaveLength(1);
  });
});
