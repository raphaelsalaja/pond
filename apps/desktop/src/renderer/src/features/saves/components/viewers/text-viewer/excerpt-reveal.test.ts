import { describe, expect, it } from "vitest";
import { passageRange } from "./excerpt-reveal";

function page(html: string): HTMLElement {
  const root = document.createElement("div");
  root.innerHTML = html;
  document.body.append(root);
  return root;
}

const quote = (exact: string, prefix = "", suffix = "") => ({
  exact,
  prefix,
  suffix,
});

describe("finding an Excerpt's passage on the page", () => {
  it("spans the passage across blocks and inline marks", () => {
    const root = page(
      "<p>Intro.</p><p>The <strong>effect</strong> held.</p><p>It held twice.</p>",
    );

    const range = passageRange(
      root,
      quote("The effect held.\nIt held twice."),
      null,
    );

    expect(range?.toString()).toBe("The effect held.It held twice.");
  });

  it("tells a repeated passage apart by the words around it", () => {
    const root = page("<p>First: same words.</p><p>Second: same words.</p>");

    const range = passageRange(root, quote("same words.", "Second: ", ""), 0);

    expect(range?.startContainer.textContent).toBe("Second: same words.");
  });

  it("finds a reworded passage, and nothing when it's gone", () => {
    const root = page(
      "<p>The measured effect held across every cohort we tried.</p>",
    );

    expect(
      passageRange(
        root,
        quote("The measured effect held across every cohort."),
        null,
      )?.toString(),
    ).toContain("The measured effect held across every cohort");
    expect(passageRange(root, quote("Nothing like this at all."), null)).toBe(
      null,
    );
  });
});
