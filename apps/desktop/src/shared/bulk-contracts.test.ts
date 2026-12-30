import { describe, expect, it } from "vitest";
import { BulkEditSchema } from "./bulk-contracts";

describe("BulkEditSchema", () => {
  /** What `pond saves trash`, `restore` and `purge` send. */
  it.each(["trash", "untrash", "purge"])(
    "takes %s as an operation with a kind",
    (kind) => {
      expect(
        BulkEditSchema.safeParse({ ids: ["save-1"], operation: { kind } })
          .success,
      ).toBe(true);
    },
  );

  it.each(["trash", "restore", "purge"])(
    "refuses %s written as a word, as the CLI used to send it",
    (operation) => {
      expect(
        BulkEditSchema.safeParse({ ids: ["save-1"], operation }).success,
      ).toBe(false);
    },
  );
});
