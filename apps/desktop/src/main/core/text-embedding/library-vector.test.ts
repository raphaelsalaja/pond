import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embeddingDimensions } from "../../../shared/embeddings";
import { saveDirIn } from "../../paths";
import {
  decodeVector,
  encodeVector,
  isVectorFileName,
  readLibraryTextVector,
  removeLibraryTextVector,
  writeLibraryTextVector,
} from "./library-vector";
import type { VectorSlot } from "./library-vector";

const vector = Array.from({ length: embeddingDimensions() }, (_, at) =>
  Math.fround(Math.sin(at) / 7),
);

const kept: VectorSlot = { id: "kept", files: [] };
const purged: VectorSlot = { id: "purged", files: [] };
/** A Save whose own original is called `embedding.json`. */
const named: VectorSlot = {
  id: "named",
  files: [{ kind: "document", path: "Embedding.json", sha256: "", size: 2 }],
};

describe("a Save's vector in the Library", () => {
  let root = "";
  const file = (id: string, name = "embedding.json") =>
    join(saveDirIn(root, id), name);
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pond-library-vector-"));
    for (const id of ["kept", "named"]) {
      mkdirSync(saveDirIn(root, id), { recursive: true });
      writeFileSync(file(id, "info.json"), "{}");
    }
    mkdirSync(saveDirIn(root, "purged"), { recursive: true });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("reads back the numbers it wrote, in a quarter of their written length", async () => {
    await writeLibraryTextVector(
      kept,
      { model: "m@1", input: "abc", vector },
      root,
    );
    expect(await readLibraryTextVector(kept, root)).toEqual({
      model: "m@1",
      input: "abc",
      vector,
    });
    expect(statSync(file("kept")).size).toBeLessThan(
      JSON.stringify(vector).length / 2,
    );
  });

  it("leaves a file that already holds this model and input alone", async () => {
    const before = readFileSync(file("kept"), "utf8");
    await writeLibraryTextVector(
      kept,
      { model: "m@1", input: "abc", vector: vector.map((value) => -value) },
      root,
    );
    expect(readFileSync(file("kept"), "utf8")).toBe(before);

    await writeLibraryTextVector(
      kept,
      { model: "m@1", input: "def", vector },
      root,
    );
    expect((await readLibraryTextVector(kept, root))?.input).toBe("def");
  });

  it("never touches a Save's own file of the same name", async () => {
    const original = '{"mine":true}';
    writeFileSync(file("named", "Embedding.json"), original);

    await writeLibraryTextVector(
      named,
      { model: "m@1", input: "abc", vector },
      root,
    );
    expect(await readLibraryTextVector(named, root)).toBeNull();
    await removeLibraryTextVector(named, root);

    expect(readdirSync(saveDirIn(root, "named")).sort()).toEqual([
      "Embedding.json",
      "info.json",
    ]);
    expect(readFileSync(file("named", "Embedding.json"), "utf8")).toBe(
      original,
    );
  });

  it("knows the copies sync tools make when two computers write at once", () => {
    for (const name of [
      "embedding.json",
      "embedding 2.json",
      "embedding (1).json",
      "embedding (conflicted copy).json",
      "embedding (Ada's conflicted copy 2026-12-28).json",
      "embedding.sync-conflict-20261228-175734-ABCDEFG.json",
    ]) {
      expect(isVectorFileName(name), name).toBe(true);
    }
    /** Names a person could give a file of their own are left alone. */
    for (const name of [
      "embeddings.json",
      "embedding.txt",
      "info.json",
      "embedding-café.json",
      "embedding-STUDIO.json",
      "embedding (draft).json",
      "embedding notes.json",
      "embedding.sync-conflict-notes.json",
    ]) {
      expect(isVectorFileName(name), name).toBe(false);
    }
  });

  it("keeps a Save's own file whose name the folder spells in another Unicode form", async () => {
    /** iCloud Drive can hand a name back decomposed while the index holds it composed. */
    const composed = "embedding (José's conflicted copy).json".normalize("NFC");
    const decomposed = composed.normalize("NFD");
    expect(decomposed).not.toBe(composed);
    const slot: VectorSlot = {
      id: "kept",
      files: [{ kind: "document", path: composed, sha256: "", size: 2 }],
    };
    writeFileSync(file("kept", decomposed), "{}");
    await writeLibraryTextVector(
      slot,
      { model: "m@1", input: "jkl", vector },
      root,
    );
    await removeLibraryTextVector(slot, root);
    expect(
      readdirSync(saveDirIn(root, "kept")).map((name) => name.normalize("NFC")),
    ).toContain(composed);
    rmSync(file("kept", decomposed), { force: true });
  });

  it("clears those copies when it writes or removes the vector, but not a Save's own file", async () => {
    const slot: VectorSlot = {
      id: "kept",
      files: [
        { kind: "document", path: "embedding (1).json", sha256: "", size: 2 },
      ],
    };
    writeFileSync(file("kept", "embedding 2.json"), "{}");
    writeFileSync(file("kept", "embedding (1).json"), "{}");
    await writeLibraryTextVector(
      slot,
      { model: "m@1", input: "ghi", vector },
      root,
    );
    expect(existsSync(file("kept", "embedding 2.json"))).toBe(false);
    expect(existsSync(file("kept", "embedding (1).json"))).toBe(true);

    writeFileSync(file("kept", "embedding 2.json"), "{}");
    await removeLibraryTextVector(slot, root);
    expect(readdirSync(saveDirIn(root, "kept")).sort()).toEqual([
      "embedding (1).json",
      "info.json",
    ]);
  });

  it("writes nothing into a folder whose Save was purged", async () => {
    await writeLibraryTextVector(
      purged,
      { model: "m@1", input: "abc", vector },
      root,
    );
    expect(await readLibraryTextVector(purged, root)).toBeNull();
  });

  it("reads a file it can't trust as no vector", async () => {
    expect(decodeVector(encodeVector(vector.slice(1)))).toBeNull();
    expect(
      decodeVector(encodeVector([Number.NaN, ...vector.slice(1)])),
    ).toBeNull();
    writeFileSync(file("kept"), "{ not json");
    expect(await readLibraryTextVector(kept, root)).toBeNull();
    writeFileSync(
      file("kept"),
      JSON.stringify({ schemaVersion: 1, updatedAt: 1, data: { text: {} } }),
    );
    expect(await readLibraryTextVector(kept, root)).toBeNull();
  });

  it("removes the file, and a missing one is no error", async () => {
    await removeLibraryTextVector(kept, root);
    await removeLibraryTextVector(kept, root);
    expect(await readLibraryTextVector(kept, root)).toBeNull();
  });
});
