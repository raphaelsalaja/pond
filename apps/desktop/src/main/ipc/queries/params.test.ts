import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FlagParam, query, StringParam } from "./params";

describe("query transport parsing", () => {
  it("retains the input schema used by the handler", () => {
    const schema = z.object({ name: z.string().min(1) });
    const handler = query(schema, ({ name }) => name);
    expect(handler.inputSchema).toBe(schema);
    expect(() => handler({ name: "" })).toThrow();
  });
  it("applies legacy coercion before invoking a domain operation", () => {
    const operation = query(z.object({ id: StringParam }), ({ id }) => id);
    expect(operation({ id: 42 })).toBe("42");
    expect(operation()).toBe("");
  });
  it("reads a missing flag as off", () => {
    const operation = query(
      z.object({ deletedOnly: FlagParam }),
      ({ deletedOnly }) => deletedOnly,
    );
    expect(operation({})).toBe(false);
    expect(operation({ deletedOnly: true })).toBe(true);
  });
  it("rejects malformed required input before invoking the operation", () => {
    const handled: Array<Array<string>> = [];
    const operation = query(z.object({ ids: z.array(z.string()) }), ({ ids }) =>
      handled.push(ids),
    );
    expect(() => operation({ ids: "wrong" })).toThrow();
    expect(handled).toEqual([]);
    operation({ ids: ["save-1"] });
    expect(handled).toEqual([["save-1"]]);
  });
});
