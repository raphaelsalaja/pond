import { describe, expect, it } from "vitest";
import { inPageTwitterNormalize } from "./normalize";

const { parseMetric } = inPageTwitterNormalize();

describe("parseMetric", () => {
  it("reads compact counts", () => {
    expect(parseMetric("1.2K")).toBe(1200);
    expect(parseMetric("3M Views")).toBe(3_000_000);
    expect(parseMetric("2,450 Likes. Like")).toBe(2450);
  });

  it("does not read the B of Bookmarks as billions", () => {
    expect(parseMetric("48 Bookmarks. Bookmark")).toBe(48);
    expect(parseMetric("1 Bookmark")).toBe(1);
    expect(parseMetric("2.4K Bookmarks")).toBe(2400);
  });
});

describe("upgradeTwimgUrl", () => {
  const { upgradeTwimgUrl } = inPageTwitterNormalize();

  it("asks for the original of a photo the page shows as WebP in a format X serves", () => {
    expect(
      upgradeTwimgUrl(
        "https://pbs.twimg.com/media/Photo1?format=webp&name=small",
      ),
    ).toBe("https://pbs.twimg.com/media/Photo1?format=jpg&name=orig");
  });

  it("keeps the format of a JPEG or PNG photo", () => {
    expect(
      upgradeTwimgUrl(
        "https://pbs.twimg.com/media/Photo1?format=png&name=small",
      ),
    ).toBe("https://pbs.twimg.com/media/Photo1?format=png&name=orig");
    expect(upgradeTwimgUrl("https://pbs.twimg.com/media/Photo1.jpg")).toBe(
      "https://pbs.twimg.com/media/Photo1.jpg?name=orig",
    );
  });
});
