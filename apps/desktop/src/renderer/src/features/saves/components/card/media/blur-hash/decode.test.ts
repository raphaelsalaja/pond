import { decode } from "blurhash";
import { describe, expect, it } from "vitest";
import { decodeBlurhash } from "./decode";

const HASHES = [
  "LEHV6nWB2yk8pyo0adR*.7kCMdnj",
  "LGF5]+Yk^6#M@-5c,1J5@[or[Q6.",
  "L6PZfSi_.AyE_3t7t7R**0o#DgR4",
  "UBL_:rOpGG-oBUNG,qRj2so|=eE1w^n4S5NH",
  "00OZZy",
];

describe("decodeBlurhash", () => {
  it.each(HASHES)("paints %s as the blurhash package does", (hash) => {
    for (const size of [16, 32]) {
      const expected = decode(hash, size, size);
      const actual = decodeBlurhash(hash, size);
      expect(actual).toHaveLength(expected.length);
      const furthest = actual.reduce(
        (most, value, index) =>
          Math.max(most, Math.abs(value - (expected[index] ?? 0))),
        0,
      );
      /** Summing in another order can round a channel to the next step. */
      expect(furthest).toBeLessThanOrEqual(1);
    }
  });

  it.each(["", "LEHV6n", "LEHV6nWB2yk8pyo0adR*.7kCMdné"])(
    "refuses %j",
    (hash) => {
      expect(() => decodeBlurhash(hash, 16)).toThrow();
    },
  );
});
