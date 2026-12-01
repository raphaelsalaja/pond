import { describe, expect, it } from "vitest";
import { htmlToText } from "./html-text";

describe("htmlToText", () => {
  it("drops figures and keeps list items", () => {
    expect(
      htmlToText(
        "<h2>Steps</h2><figure><img src=x></figure><ul><li>One</li><li>Two</li></ul>",
      ),
    ).toBe("Steps\n\n- One\n\n- Two");
  });
});
