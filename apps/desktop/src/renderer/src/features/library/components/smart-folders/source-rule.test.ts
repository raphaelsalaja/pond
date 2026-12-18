import { sourceIdentity } from "@pond/schema/domain";
import { matches } from "@pond/schema/filters/match";
import type { Query } from "@pond/schema/filters/types";
import { describe, expect, it } from "vitest";
import { sourceRuleChoices } from "@/features/sources";
import { rankSourceChoices } from "@/shared/components/conditions-editor/source-choices";
import { sourceOptions } from "../filter-menu/source-options";

const saves = [
  { id: "post", source: "instagram", url: "https://www.instagram.com/p/1/" },
  { id: "reel", source: "instagram", url: "https://instagram.com/reel/2/" },
  { id: "tweet", source: "twitter", url: "https://x.com/pond/status/3" },
  { id: "link", source: "web", url: "https://kottke.org/26/12/a" },
  { id: "file", source: "local", url: "file:///Users/me/a.png" },
];

const identities = [...new Set(saves.map((save) => sourceIdentity(save)))];

function matching(query: Query): Array<string> {
  return saves.flatMap((save) => (matches(query, save) ? [save.id] : []));
}

function filterQuery(label: string): Query {
  const option = sourceOptions(identities).find((o) => o.label === label);
  if (!option) throw new Error(`Missing Library filter option ${label}`);
  return { combinator: "and", rules: [option.predicate] };
}

function pick(typed: string): string {
  const [best] = rankSourceChoices(sourceRuleChoices(identities), typed);
  if (!best) throw new Error(`Nothing matches ${typed}`);
  return best.value;
}

describe("a Source picked in a rule", () => {
  it.each([
    ["Instagram", "Instagram"],
    ["instagram", "Instagram"],
    ["https://www.instagram.com", "Instagram"],
    ["twitter", "Twitter"],
    ["kottke", "kottke.org"],
    ["local", "Local Files"],
  ])("%s matches the same Saves as the %s Library filter", (typed, label) => {
    const filtered = matching(filterQuery(label));
    expect(filtered.length).toBeGreaterThan(0);
    for (const operator of ["eq", "in"] as const) {
      const value = operator === "in" ? [pick(typed)] : pick(typed);
      expect(
        matching({
          combinator: "and",
          rules: [{ field: "source", operator, value }],
        }),
      ).toEqual(filtered);
    }
  });

  it("excludes the same Saves with is none of", () => {
    expect(
      matching({
        combinator: "and",
        rules: [
          { field: "source", operator: "nin", value: [pick("Instagram")] },
        ],
      }),
    ).toEqual(["tweet", "link", "file"]);
  });
});
