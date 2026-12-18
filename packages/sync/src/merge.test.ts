import { describe, expect, it } from "vitest";
import tagCases from "../test-vectors/save-tags.json";
import { mergeJson, mergeSaveTags } from "./merge";

describe("mergeJson", () => {
  it("keeps edits to different keys from both sides", () => {
    const base = { title: "a", rating: 0, favorite: false };
    expect(
      mergeJson(
        base,
        { ...base, rating: 5 },
        { ...base, favorite: true },
        false,
      ),
    ).toEqual({ title: "a", rating: 5, favorite: true });
  });

  it("lets the chosen side win where both changed one value", () => {
    const base = { title: "a" };
    expect(
      mergeJson(base, { title: "ours" }, { title: "theirs" }, true),
    ).toEqual({ title: "ours" });
    expect(
      mergeJson(base, { title: "ours" }, { title: "theirs" }, false),
    ).toEqual({ title: "theirs" });
  });

  it("merges nested records key by key", () => {
    const base = { userData: { rating: 0, favorite: false } };
    expect(
      mergeJson(
        base,
        { userData: { rating: 4, favorite: false } },
        { userData: { rating: 0, favorite: true } },
        false,
      ),
    ).toEqual({ userData: { rating: 4, favorite: true } });
  });

  it("merges lists of records by id", () => {
    const base = {
      folders: [
        { id: "a", name: "A" },
        { id: "b", name: "B" },
      ],
    };
    const ours = {
      folders: [
        { id: "a", name: "Renamed" },
        { id: "b", name: "B" },
        { id: "c", name: "C" },
      ],
    };
    const theirs = {
      folders: [
        { id: "a", name: "A" },
        { id: "d", name: "D" },
      ],
    };
    expect(mergeJson(base, ours, theirs, false)).toEqual({
      folders: [
        { id: "a", name: "Renamed" },
        { id: "c", name: "C" },
        { id: "d", name: "D" },
      ],
    });
  });

  it("keeps a value one side edited and the other deleted", () => {
    const base = { note: "x", tags: ["a"] };
    expect(
      mergeJson(base, { tags: ["a"] }, { note: "edited", tags: ["a"] }, true),
    ).toEqual({
      tags: ["a"],
      note: "edited",
    });
  });

  it("drops a key one side deleted and the other left alone", () => {
    const base = { note: "x", tags: ["a"] };
    expect(mergeJson(base, { tags: ["a"] }, base, false)).toEqual({
      tags: ["a"],
    });
  });

  it("treats plain lists as one value", () => {
    const base = { tags: ["a"] };
    expect(
      mergeJson(base, { tags: ["a", "b"] }, { tags: ["a", "c"] }, false),
    ).toEqual({
      tags: ["a", "c"],
    });
  });

  it("merges two documents that share no base", () => {
    expect(
      mergeJson(null, { a: 1, both: "ours" }, { b: 2, both: "theirs" }, true),
    ).toEqual({
      a: 1,
      both: "ours",
      b: 2,
    });
  });
});

describe("mergeSaveTags", () => {
  it.each(tagCases)("$name", ({ base, older, newer, expected }) => {
    expect(mergeSaveTags(base, older, newer)).toEqual(expected);
  });

  it("keeps both initial lists without a shared version", () => {
    expect(mergeSaveTags(undefined, ["red"], ["blue"])).toEqual([
      "red",
      "blue",
    ]);
  });

  it("leaves malformed tags to the normal JSON merge", () => {
    expect(mergeSaveTags([42], [], ["sky"])).toBeUndefined();
  });
});
