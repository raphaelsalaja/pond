// @vitest-environment jsdom
import { expect, it } from "vitest";
import { z } from "zod";
import { SECTION_CONFIGS } from "./sections";

const MINOR_WORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "for",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
]);
const UNITS = new Set(["px", "fps", "p"]);

function optionLabels(): Array<string> {
  const labels: Array<string> = [];
  for (const config of SECTION_CONFIGS.values()) {
    for (const group of config.groups ?? []) {
      for (const item of group.items ?? []) {
        if (item.control !== "select") continue;
        for (const option of item.options) {
          const label = z.string().safeParse(option.label);
          if (label.success) labels.push(label.data);
        }
      }
    }
  }
  return labels;
}

it("writes select options in Title Case", () => {
  const offenders = optionLabels().filter((label) =>
    label
      .split(/[\s ]+/)
      .slice(1)
      .some(
        (word) =>
          /^[a-z]/.test(word) && !MINOR_WORDS.has(word) && !UNITS.has(word),
      ),
  );
  expect(offenders).toEqual([]);
});

it("keeps a number and its unit on one line", () => {
  const offenders = optionLabels().filter((label) =>
    /\d (?:px|fps|KB|MB|GB|TB)\b/.test(label),
  );
  expect(offenders).toEqual([]);
});
