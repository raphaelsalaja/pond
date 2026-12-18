import { describe, expect, it } from "vitest";
import { rankSourceChoices, sourceQueryValue } from "./source-choices";

const choices = [
  { value: "x.com", label: "Twitter", detail: "x.com" },
  { value: "instagram.com", label: "Instagram", detail: "instagram.com" },
  { value: "kottke.org", label: "kottke.org" },
  { value: "instagram", label: "Instagram", detail: "instagram" },
];

describe("source rule values", () => {
  it("stores a pasted URL or host as the identity the Library filter uses", () => {
    expect(sourceQueryValue("https://www.instagram.com/p/abc/")).toBe(
      "instagram.com",
    );
    expect(sourceQueryValue("www.Instagram.com")).toBe("instagram.com");
    expect(sourceQueryValue("twitter.com/pond")).toBe("x.com");
    expect(sourceQueryValue("are.na")).toBe("are.na");
    expect(sourceQueryValue("  Instagram ")).toBe("instagram");
    expect(sourceQueryValue("   ")).toBe("");
  });

  it("finds a source by its name or its domain, closest first", () => {
    expect(rankSourceChoices(choices, "Instagram").map((c) => c.value)).toEqual(
      ["instagram.com", "instagram"],
    );
    expect(rankSourceChoices(choices, "insta").map((c) => c.value)).toEqual([
      "instagram.com",
      "instagram",
    ]);
    expect(rankSourceChoices(choices, "x.com").map((c) => c.value)).toEqual([
      "x.com",
    ]);
    expect(
      rankSourceChoices(choices, "https://www.instagram.com/p/abc").map(
        (c) => c.value,
      ),
    ).toEqual(["instagram.com"]);
    expect(rankSourceChoices(choices, "kott").map((c) => c.value)).toEqual([
      "kottke.org",
    ]);
  });

  it("keeps the Library's order until something is typed", () => {
    expect(rankSourceChoices(choices, " ")).toEqual(choices);
  });
});
