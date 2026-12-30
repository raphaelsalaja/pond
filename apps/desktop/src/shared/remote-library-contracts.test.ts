import { describe, expect, it } from "vitest";
import {
  REMOTE_FOLDER_NAME_MAX,
  RemoteOrganizeInputSchema,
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
