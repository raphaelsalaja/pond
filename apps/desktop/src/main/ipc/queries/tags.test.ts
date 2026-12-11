import { expect, it } from "vitest";
import { tagsQueries } from "./tags";

it("accepts an optional tag limit and rejects invalid limits", () => {
  const schema = tagsQueries["tags.list"].inputSchema;
  expect(schema.parse({})).toEqual({});
  expect(schema.parse({ limit: 1 })).toEqual({ limit: 1 });
  expect(schema.safeParse({ limit: -1 }).success).toBe(false);
  expect(schema.safeParse({ limit: 1.5 }).success).toBe(false);
});
