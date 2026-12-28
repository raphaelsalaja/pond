import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { embeddingDimensions } from "../../../shared/embeddings";
import { saveDirIn } from "../../paths";
import {
  decodeVector,
  encodeVector,
  readLibraryTextVector,
  removeLibraryTextVector,
  writeLibraryTextVector,
} from "./library-vector";

const vector = Array.from({ length: embeddingDimensions() }, (_, at) =>
  Math.fround(Math.sin(at) / 7),
);

describe("a Save's vector in the Library", () => {
  let root = "";
  const file = (id: string) => join(saveDirIn(root, id), "embedding.json");
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "pond-library-vector-"));
    mkdirSync(saveDirIn(root, "kept"), { recursive: true });
    writeFileSync(join(saveDirIn(root, "kept"), "info.json"), "{}");
    mkdirSync(saveDirIn(root, "purged"), { recursive: true });
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it("reads back the numbers it wrote, in a quarter of their written length", async () => {
    await writeLibraryTextVector(
      "kept",
      { model: "m@1", input: "abc", vector },
      root,
    );
    expect(await readLibraryTextVector("kept", root)).toEqual({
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
      "kept",
      { model: "m@1", input: "abc", vector: vector.map((value) => -value) },
      root,
    );
    expect(readFileSync(file("kept"), "utf8")).toBe(before);

    await writeLibraryTextVector(
      "kept",
      { model: "m@1", input: "def", vector },
      root,
    );
    expect((await readLibraryTextVector("kept", root))?.input).toBe("def");
  });

  it("writes nothing into a folder whose Save was purged", async () => {
    await writeLibraryTextVector(
      "purged",
      { model: "m@1", input: "abc", vector },
      root,
    );
    expect(await readLibraryTextVector("purged", root)).toBeNull();
  });

  it("reads a file it can't trust as no vector", async () => {
    expect(decodeVector(encodeVector(vector.slice(1)))).toBeNull();
    expect(
      decodeVector(encodeVector([Number.NaN, ...vector.slice(1)])),
    ).toBeNull();
    writeFileSync(file("kept"), "{ not json");
    expect(await readLibraryTextVector("kept", root)).toBeNull();
    writeFileSync(
      file("kept"),
      JSON.stringify({ schemaVersion: 1, updatedAt: 1, data: { text: {} } }),
    );
    expect(await readLibraryTextVector("kept", root)).toBeNull();
  });

  it("removes the file, and a missing one is no error", async () => {
    await removeLibraryTextVector("kept", root);
    await removeLibraryTextVector("kept", root);
    expect(await readLibraryTextVector("kept", root)).toBeNull();
  });
});
