import { expect, it } from "vitest";
import { appearanceSection } from "./config-appearance";

it("offers text size independently of interface zoom", () => {
  const font = (appearanceSection.groups ?? []).find(
    (group) => group.title === "Font",
  );
  const item = font?.items?.find((entry) => entry.key === "textZoom");

  expect(item).toMatchObject({
    control: "range",
    prefsKey: "window",
    title: "Text Size",
    min: 80,
    max: 150,
    step: 5,
    suffix: "%",
  });
});
