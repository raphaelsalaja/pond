import type { JsonValue } from "@pond/schema/json";
import { describe, expect, it } from "vitest";
import {
  REMOTE_BULK_MAX,
  REMOTE_FOLDER_NAME_MAX,
  RemoteBulkEditInputSchema,
  REMOTE_RULES_MAX,
  RemoteEditInputSchema,
  RemoteOrganizeInputSchema,
  RemoteScopeSchema,
} from "./remote-library-contracts";

/** What a page could send, shaped like a change or not. */
type Sent = Record<string, string | boolean | null>;

function accepts(input: Sent) {
  return RemoteOrganizeInputSchema.safeParse(input).success;
}

describe("a change the Remote Library window sends", () => {
  it("takes a folder made, renamed or removed", () => {
    expect(
      accepts({ kind: "folder.create", name: "Quay", parentId: null }),
    ).toBe(true);
    expect(
      accepts({
        kind: "folder.rename",
        id: "folder-1",
        name: "a".repeat(REMOTE_FOLDER_NAME_MAX),
      }),
    ).toBe(true);
    expect(accepts({ kind: "folder.delete", id: "folder-1" })).toBe(true);
  });

  it("refuses a kind it doesn't know", () => {
    expect(accepts({ kind: "folder.purge", id: "folder-1" })).toBe(false);
    expect(accepts({ kind: "settings.set", name: "x" })).toBe(false);
    expect(accepts({ id: "folder-1" })).toBe(false);
  });

  it("refuses a name over the limit, an empty name and an empty id", () => {
    const long = "a".repeat(REMOTE_FOLDER_NAME_MAX + 1);
    expect(accepts({ kind: "folder.create", name: long, parentId: null })).toBe(
      false,
    );
    expect(accepts({ kind: "folder.rename", id: "folder-1", name: long })).toBe(
      false,
    );
    expect(accepts({ kind: "folder.create", name: "  ", parentId: null })).toBe(
      false,
    );
    expect(accepts({ kind: "folder.rename", id: "", name: "Quay" })).toBe(
      false,
    );
    expect(accepts({ kind: "folder.delete", id: "" })).toBe(false);
    expect(accepts({ kind: "folder.create", name: "Quay", parentId: "" })).toBe(
      false,
    );
  });

  it("never carries a request to move a removed folder's Saves to Trash", () => {
    const parsed = RemoteOrganizeInputSchema.parse({
      kind: "folder.delete",
      id: "folder-1",
      trashSaves: true,
    });
    expect(parsed).toEqual({ kind: "folder.delete", id: "folder-1" });
  });

  it("takes a new tag, a tag to convert and two groups to merge", () => {
    expect(accepts({ kind: "tag.create", name: "tide" })).toBe(true);
    expect(accepts({ kind: "tag.toGroup", name: "tide" })).toBe(true);
    expect(accepts({ kind: "group.merge", from: "Places", to: "Coasts" })).toBe(
      true,
    );
    expect(accepts({ kind: "group.merge", from: "Places" })).toBe(false);
    expect(accepts({ kind: "tag.create" })).toBe(false);
  });

  it("refuses empty and over-long tag and group names", () => {
    const long = "a".repeat(201);
    for (const name of ["", "   ", long]) {
      expect(accepts({ kind: "tag.rename", from: "coast", to: name })).toBe(
        false,
      );
      expect(accepts({ kind: "tag.rename", from: name, to: "coast" })).toBe(
        false,
      );
      expect(accepts({ kind: "tag.delete", name })).toBe(false);
      expect(accepts({ kind: "group.create", name })).toBe(false);
      expect(accepts({ kind: "tag.create", name })).toBe(false);
      expect(accepts({ kind: "tag.toGroup", name })).toBe(false);
      expect(accepts({ kind: "group.merge", from: name, to: "Places" })).toBe(
        false,
      );
      expect(accepts({ kind: "group.merge", from: "Places", to: name })).toBe(
        false,
      );
      expect(accepts({ kind: "group.rename", from: "Places", to: name })).toBe(
        false,
      );
      expect(accepts({ kind: "group.delete", name })).toBe(false);
      expect(accepts({ kind: "group.add", tag: name, group: "Places" })).toBe(
        false,
      );
      expect(accepts({ kind: "group.add", tag: "coast", group: name })).toBe(
        false,
      );
      expect(
        RemoteOrganizeInputSchema.safeParse({
          kind: "tag.merge",
          from: ["coast"],
          to: name,
        }).success,
      ).toBe(false);
      expect(
        RemoteOrganizeInputSchema.safeParse({
          kind: "tag.merge",
          from: [name],
          to: "coast",
        }).success,
      ).toBe(false);
    }
    expect(
      RemoteOrganizeInputSchema.safeParse({
        kind: "tag.merge",
        from: [],
        to: "coast",
      }).success,
    ).toBe(false);
    expect(accepts({ kind: "tag.rename", from: "coast", to: "shore" })).toBe(
      true,
    );
  });
});

/** That many Save ids. */
function ids(count: number) {
  return Array.from({ length: count }, (_, index) => `save-${index}`);
}

const createView = (query: JsonValue) =>
  RemoteOrganizeInputSchema.safeParse({
    kind: "view.create",
    name: "Quays",
    from: { kind: "rules", query },
  });
const updateView = (query: JsonValue, id = "view-1") =>
  RemoteOrganizeInputSchema.safeParse({ kind: "view.update", id, query });

describe("a Smart Folder's rules from the Remote Library window", () => {
  const rules = {
    combinator: "and",
    rules: [{ field: "title", operator: "contains", value: "quay" }],
  };
  it("takes rules the Library window's own schema passes, and sends on only what it names", () => {
    expect(createView(rules).success).toBe(true);
    expect(updateView(rules).success).toBe(true);
    const nested = {
      combinator: "or",
      not: true,
      rules: [rules, { field: "rating", operator: "gte", value: 4 }],
    };
    expect(updateView(nested).success).toBe(true);
    const padded = updateView({ ...rules, extra: "dropped" });
    expect(padded.success && padded.data).toEqual({
      kind: "view.update",
      id: "view-1",
      query: rules,
    });
  });

  it("refuses rules that aren't rules, an unknown field, rules too long to send and an empty id", () => {
    const refused: ReadonlyArray<JsonValue> = [
      null,
      "everything",
      { combinator: "xor", rules: [] },
      { combinator: "and" },
      {
        combinator: "and",
        rules: [{ field: "password", operator: "eq", value: "x" }],
      },
      {
        combinator: "and",
        rules: [{ field: "title", operator: "matches", value: "x" }],
      },
      {
        combinator: "and",
        rules: [
          {
            field: "title",
            operator: "contains",
            value: "a".repeat(REMOTE_RULES_MAX),
          },
        ],
      },
    ];
    for (const query of refused) {
      expect(createView(query).success).toBe(false);
      expect(updateView(query).success).toBe(false);
    }
    expect(updateView(rules, "").success).toBe(false);
  });
});

describe("an edit to several Saves the Remote Library window sends", () => {
  it("takes up to the most Saves one edit changes, and no more", () => {
    for (const kind of ["trash", "restore"] as const) {
      expect(
        RemoteBulkEditInputSchema.safeParse({
          kind,
          ids: ids(REMOTE_BULK_MAX),
        }).success,
      ).toBe(true);
      expect(
        RemoteBulkEditInputSchema.safeParse({
          kind,
          ids: ids(REMOTE_BULK_MAX + 1),
        }).success,
      ).toBe(false);
    }
  });

  it("refuses no Saves, an empty id and a rating out of range", () => {
    const refused = [
      { kind: "trash", ids: [] },
      { kind: "trash", ids: [""] },
      { kind: "rating", ids: ["save-1"], rating: 6 },
      { kind: "rating", ids: ["save-1"], rating: -1 },
      { kind: "purge", ids: ["save-1"] },
    ];
    for (const input of refused) {
      expect(RemoteBulkEditInputSchema.safeParse(input).success).toBe(false);
    }
  });
});

describe("a folder move from the Remote Library window", () => {
  it("takes a folder, where it goes and what it goes before, and nothing unnamed", () => {
    const move = { kind: "folder.move", id: "folder-1" };
    const accepted = [
      { ...move, parentId: null },
      { ...move, parentId: "folder-2" },
      { ...move, parentId: null, beforeId: "folder-3" },
    ];
    for (const input of accepted) {
      expect(RemoteOrganizeInputSchema.safeParse(input).success).toBe(true);
    }
    const refused = [
      move,
      { ...move, id: "", parentId: null },
      { ...move, parentId: "" },
      { ...move, parentId: null, beforeId: "" },
      { ...move, parentId: 7 },
      { ...move, parentId: null, beforeId: null },
    ];
    for (const input of refused) {
      expect(RemoteOrganizeInputSchema.safeParse(input).success).toBe(false);
    }
  });
});

describe("a Save's new name from the Remote Library window", () => {
  it("is 1 to 200 characters once trimmed", () => {
    const rename = { kind: "title", id: "save-1" };
    const parsed = RemoteEditInputSchema.safeParse({
      ...rename,
      title: "  Quay  ",
    });
    expect(parsed.success && parsed.data).toEqual({ ...rename, title: "Quay" });
    for (const title of ["", "   ", "a".repeat(201), null, 7]) {
      expect(
        RemoteEditInputSchema.safeParse({ ...rename, title }).success,
      ).toBe(false);
    }
    expect(
      RemoteEditInputSchema.safeParse({ ...rename, title: "a".repeat(200) })
        .success,
    ).toBe(true);
    expect(
      RemoteEditInputSchema.safeParse({ kind: "title", id: "", title: "Quay" })
        .success,
    ).toBe(false);
  });
});

describe("what the Remote Library window asks to list", () => {
  it("takes the Library's fixed lists and nothing else by that kind", () => {
    for (const place of ["inbox", "uncategorized", "untagged", "trash"]) {
      expect(
        RemoteScopeSchema.safeParse({ kind: "place", place }).success,
      ).toBe(true);
    }
    const refused = [
      { kind: "place", place: "hidden" },
      { kind: "place", place: "" },
      { kind: "place" },
      { kind: "everything" },
    ];
    for (const input of refused) {
      expect(RemoteScopeSchema.safeParse(input).success).toBe(false);
    }
  });
});
