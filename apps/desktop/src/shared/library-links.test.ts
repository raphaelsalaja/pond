import { expect, it } from "vitest";
import {
  excerptLinkTarget,
  libraryExcerptLink,
  librarySaveLink,
  linkedSaveIds,
  linkMatchesLibrary,
} from "./library-links";

it("encodes library identity separately and refuses an identically named item in another library", () => {
  const link = new URL(librarySaveLink("original library", "save-id"));
  expect(link.searchParams.get("library")).toBe("original library");
  expect(linkMatchesLibrary(link, "original library")).toBe(true);
  expect(linkMatchesLibrary(link, "another library")).toBe(false);
  expect(
    linkMatchesLibrary(new URL("pond://item/legacy"), "current library"),
  ).toBe(true);
});

it("finds every Save a Note links to, once each", () => {
  expect([
    ...linkedSaveIds(
      "[A](pond://item/a) [[B]](pond://item/b?library=x) [A again](pond://item/a) <pond://item/c%20d> pond://folder/f",
    ),
  ]).toEqual(["a", "b", "c d"]);
  expect(linkedSaveIds("[bad](pond://item/%E0%A4%A)").size).toBe(0);
});

it("reads an Excerpt link back, with its Library, and nothing else", () => {
  const id = "01JD0000000000000000000000";
  expect(excerptLinkTarget(libraryExcerptLink("lib", id))).toEqual({
    id,
    library: "lib",
  });
  expect(excerptLinkTarget(`pond://excerpt/${id}`)).toEqual({
    id,
    library: null,
  });
  for (const href of [
    `pond://item/${id}`,
    "pond://excerpt/not-an-id",
    `https://excerpt/${id}`,
    "not a link",
  ]) {
    expect(excerptLinkTarget(href)).toBeNull();
  }
});
