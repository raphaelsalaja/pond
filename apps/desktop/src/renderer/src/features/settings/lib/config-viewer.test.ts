import { DEFAULT_PREFS } from "@pond/schema";
import { expect, it } from "vitest";
import { viewerSection } from "./config-viewer";

function item(key: string) {
  for (const group of viewerSection.groups ?? []) {
    const found = group.items?.find((candidate) => candidate.key === key);
    if (found) return found;
  }
  throw new Error(`Missing ${key}`);
}

it("dims Spacebar Preview unless Space opens Quick Preview", () => {
  const spaceBehavior = item("spaceBehavior");
  const viewer = DEFAULT_PREFS.viewer;
  expect(spaceBehavior.disabled?.({ ...viewer, spaceAction: "preview" })).toBe(
    false,
  );
  for (const spaceAction of ["quick-look", "presentation", "none"]) {
    expect(spaceBehavior.disabled?.({ ...viewer, spaceAction })).toBe(true);
  }
});

it("lists Space Action before the Spacebar Preview it controls", () => {
  const keys = (viewerSection.groups?.[0]?.items ?? []).map((i) => i.key);
  expect(keys.indexOf("spaceAction")).toBeLessThan(
    keys.indexOf("spaceBehavior"),
  );
});

it("dims scrub speed while thumbnails stay still", () => {
  const speed = item("thumbnailSpeed");
  const viewer = DEFAULT_PREFS.viewer;
  expect(speed.disabled?.({ ...viewer, thumbnailBehavior: "still" })).toBe(
    true,
  );
  expect(speed.disabled?.({ ...viewer, thumbnailBehavior: "scrub" })).toBe(
    false,
  );
});
