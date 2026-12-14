import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { openRemoteLibrary } from "./library";
import { pairingLink, readPairingLink } from "./pairing";
import { createMemoryRemote } from "./remote";

const PAIRING = {
  endpoint: "https://abc123.r2.cloudflarestorage.com",
  region: "auto",
  bucket: "pond-library",
  accessKeyId: "AKIAEXAMPLE",
  secretAccessKey: "secret/with+symbols=",
  libraryId: "8d0c1f9a2b3e4d5f",
  libraryKey: Buffer.alloc(32, 7).toString("base64"),
};

describe("pairing link", () => {
  it("reads back what it wrote", () => {
    const link = pairingLink(PAIRING);
    expect(link.startsWith("pond://pair?c=")).toBe(true);
    expect(link.slice("pond://pair?c=".length)).not.toMatch(/[+/=]/u);
    expect(readPairingLink(link)).toEqual(PAIRING);
  });

  it("refuses other links and broken ones", () => {
    expect(readPairingLink("https://pond.so")).toBeNull();
    expect(readPairingLink("pond://pair?c=not-json")).toBeNull();
    const newer = Buffer.from(JSON.stringify({ ...PAIRING, v: 2 })).toString(
      "base64url",
    );
    expect(readPairingLink(`pond://pair?c=${newer}`)).toBeNull();
  });

  it("fits in a QR code a phone reads easily", () => {
    expect(pairingLink(PAIRING).length).toBeLessThan(600);
  });
});

/**
 * `test-vectors/pairing-v1.txt` pairs with the `bucket-v1` Library, so the iOS app checks it
 * reads the same link. Run with `POND_SYNC_WRITE_VECTORS=1` to write it again.
 */
describe("pairing fixture", () => {
  it("matches the link checked in for bucket-v1", async () => {
    const folder = join(import.meta.dirname, "..", "test-vectors");
    const expected = z
      .object({ password: z.string(), libraryId: z.string() })
      .parse(
        JSON.parse(
          readFileSync(join(folder, "bucket-v1", "expected.json"), "utf8"),
        ),
      );
    const remote = createMemoryRemote();
    const manifest = join(folder, "bucket-v1", "objects", "v1", "library.json");
    remote.objects.set(
      "v1/library.json",
      new Uint8Array(readFileSync(manifest)),
    );
    const { keys } = await openRemoteLibrary(remote, expected.password);
    const link = pairingLink({
      ...PAIRING,
      libraryId: expected.libraryId,
      libraryKey: Buffer.from(keys.libraryKey).toString("base64"),
    });
    const file = join(folder, "pairing-v1.txt");
    if (process.env.POND_SYNC_WRITE_VECTORS === "1") {
      writeFileSync(file, `${link}\n`);
    }
    expect(readFileSync(file, "utf8").trim()).toBe(link);
  });
});
