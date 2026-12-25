import { expect, it } from "vitest";
import { appearanceSection } from "./config-appearance";

it("offers text size independently of interface zoom", () => {
  const font = (appearanceSection.groups ?? []).find(
    (group) => group.title === "Font",
  );
  const item = font?.items?.find((entry) => entry.key === "textSize");

  expect(item).toMatchObject({
    control: "select",
    prefsKey: "window",
    title: "Text Size",
    align: "end",
    popupWidth: "fit",
    hideIndicators: true,
  });
  expect(item?.control === "select" ? item.options : []).toEqual(
    [11, 12, 13, 14, 15, 16, 17, 18].map((size) => ({
      value: size,
      label: `${size}\u00A0px`,
    })),
  );
});
