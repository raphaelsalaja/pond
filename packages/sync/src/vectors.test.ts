import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  chunkId,
  deriveLibraryKeys,
  deriveWrappingKey,
  open,
  seal,
} from "./crypto";
import type { Json } from "./merge";
import { formatJson, mergeJson } from "./merge";

/**
 * Fixed inputs and outputs other implementations, such as the iOS app, check
 * themselves against. Run with `POND_SYNC_WRITE_VECTORS=1` to rewrite the file
 * after a deliberate format change.
 */
const FILE = join(import.meta.dirname, "..", "test-vectors", "v1.json");

const hex = (bytes: Uint8Array) => Buffer.from(bytes).toString("hex");
const fromHex = (text: string) => new Uint8Array(Buffer.from(text, "hex"));
const utf8 = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));

const libraryKey = fromHex(
  "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
);
const nonce = fromHex("a0a1a2a3a4a5a6a7a8a9aaab");

const mergeCases: Array<{
  name: string;
  base: Json | null;
  ours: Json;
  theirs: Json;
  oursWins: boolean;
}> = [
  {
    name: "different keys",
    base: { rating: 0, favorite: false },
    ours: { rating: 5, favorite: false },
    theirs: { rating: 0, favorite: true },
    oursWins: false,
  },
  {
    name: "same key, theirs wins",
    base: { title: "a" },
    ours: { title: "ours" },
    theirs: { title: "theirs" },
    oursWins: false,
  },
  {
    name: "records by id",
    base: {
      folders: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    },
    ours: {
      folders: [
        { id: "a", name: "Renamed" },
        { id: "b", name: "B" },
        { id: "c", name: "C" },
      ],
    },
    theirs: {
      folders: [
        { id: "a", name: "A" },
        { id: "d", name: "D" },
      ],
    },
    oursWins: false,
  },
  {
    name: "edit beats delete",
    base: { note: "x", tags: ["a"] },
    ours: { tags: ["a"] },
    theirs: { note: "edited", tags: ["a"] },
    oursWins: true,
  },
  {
    name: "no shared base",
    base: null,
    ours: { a: 1, both: "ours" },
    theirs: { b: 2, both: "theirs" },
    oursWins: true,
  },
];

async function build() {
  const keys = deriveLibraryKeys(libraryKey);
  const kdf = {
    algorithm: "scrypt" as const,
    salt: Buffer.from("pond-sync-salt-1").toString("base64"),
    cost: 1024,
    blockSize: 8,
    parallelization: 1,
  };
  const context = "v1/devices/0123/head";
  const plaintext = '{"seq":1,"snapshotSeq":0,"deviceName":"Studio"}';
  return {
    libraryKey: hex(libraryKey),
    subkeys: {
      chunkSeal: hex(keys.chunkSealKey),
      chunkId: hex(keys.chunkIdKey),
      logSeal: hex(keys.logSealKey),
    },
    seal: {
      key: "logSeal",
      nonce: hex(nonce),
      context,
      plaintext,
      box: hex(seal(keys.logSealKey, utf8(plaintext), context, nonce)),
    },
    chunkId: { plaintext: "hello pond", id: chunkId(keys, utf8("hello pond")) },
    scrypt: {
      password: "correct horse",
      kdf,
      key: hex(await deriveWrappingKey("correct horse", kdf)),
    },
    merge: mergeCases.map((item) => ({
      ...item,
      result: mergeJson(item.base, item.ours, item.theirs, item.oursWins),
      formatted: formatJson(
        mergeJson(item.base, item.ours, item.theirs, item.oursWins),
      ),
    })),
  };
}

describe("test vectors", () => {
  it("match what this implementation produces", async () => {
    const built = await build();
    if (process.env.POND_SYNC_WRITE_VECTORS === "1") {
      writeFileSync(FILE, `${JSON.stringify(built, null, 2)}\n`);
    }
    expect(JSON.parse(readFileSync(FILE, "utf8"))).toEqual(built);
  });

  it("open their sealed box", () => {
    const keys = deriveLibraryKeys(libraryKey);
    const vectors = JSON.parse(readFileSync(FILE, "utf8"));
    const plain = open(
      keys.logSealKey,
      fromHex(vectors.seal.box),
      vectors.seal.context,
    );
    expect(Buffer.from(plain).toString("utf8")).toBe(vectors.seal.plaintext);
  });
});
