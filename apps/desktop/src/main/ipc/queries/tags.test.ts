import { expect, it } from "vitest";
import { tagsQueries } from "./tags";

it("accepts the first page or a later page of tags", () => {
  const schema = tagsQueries["tags.list"].inputSchema;
  expect(schema.parse({})).toEqual({});
  expect(schema.parse({ limit: 1 })).toEqual({ limit: 1 });
  expect(schema.parse({ limit: 20, offset: 40 })).toEqual({
    limit: 20,
    offset: 40,
  });
  expect(schema.safeParse({ offset: -1 }).success).toBe(false);
  expect(schema.safeParse({ limit: -1 }).success).toBe(false);
  expect(schema.safeParse({ limit: 1.5 }).success).toBe(false);
});
