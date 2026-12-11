import { describe, expect, it } from "vitest";
import { isPondPageUrl } from "./trusted-url";

describe("isPondPageUrl", () => {
  it("accepts Pond's own pages", () => {
    expect(isPondPageUrl("file:///Applications/Pond.app/index.html")).toBe(
      true,
    );
    expect(isPondPageUrl("pond://preview/1")).toBe(true);
  });

  it("rejects hidden windows on other sites and pages still loading", () => {
    expect(isPondPageUrl("https://www.pinterest.com/pin/1")).toBe(false);
    expect(isPondPageUrl("")).toBe(false);
  });
});
