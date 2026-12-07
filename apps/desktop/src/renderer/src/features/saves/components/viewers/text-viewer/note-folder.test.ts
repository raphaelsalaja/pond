import { describe, expect, it } from "vitest";
import { isNoteFolderPath, noteFolderHref } from "./note-folder";

describe("Note folder links", () => {
  it("treats only relative paths as files beside the Note", () => {
    expect(isNoteFolderPath("Pasted%20Image.png")).toBe(true);
    expect(isNoteFolderPath("./assets/plan.pdf")).toBe(true);
    expect(isNoteFolderPath("https://example.com/a.png")).toBe(false);
    expect(isNoteFolderPath("file:///Users/me/a.png")).toBe(false);
    expect(isNoteFolderPath("pond://save/a.png")).toBe(false);
    expect(isNoteFolderPath("/Users/me/a.png")).toBe(false);
    expect(isNoteFolderPath("#heading")).toBe(false);
  });

  it("writes a stored path as a link Markdown keeps whole", () => {
    expect(noteFolderHref("Pasted Image.png")).toBe("Pasted%20Image.png");
  });
});
