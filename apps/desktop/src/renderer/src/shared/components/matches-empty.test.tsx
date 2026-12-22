import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MatchesEmpty } from "./matches-empty";

describe("MatchesEmpty", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("names the query and points to the related Saves below", async () => {
    await act(async () =>
      root.render(
        <MatchesEmpty
          query="jeff"
          relatedShown
          size="card"
          onReset={() => {}}
        />,
      ),
    );

    expect(host.textContent).toContain("No Saves Match “jeff”");
    expect(host.textContent).toContain(
      "Check the spelling or browse the related Saves below.",
    );
    expect(host.textContent).toContain("Clear Search");
    expect(
      host.querySelector("[role='status']")?.getAttribute("data-size"),
    ).toBe("card");
  });

  it("keeps the filter explanation when related Saves are below", async () => {
    await act(async () =>
      root.render(
        <MatchesEmpty query="jeff" filtered relatedShown onReset={() => {}} />,
      ),
    );

    expect(host.textContent).toContain("No Results for “jeff”");
    expect(host.textContent).toContain(
      "Nothing matches this search with your filters on, but related Saves are below.",
    );
    expect(host.textContent).toContain("Clear Search and Filters");
  });

  it("keeps the full no-results copy when there are no related Saves", async () => {
    await act(async () =>
      root.render(<MatchesEmpty query="jeff" onReset={() => {}} />),
    );

    expect(host.textContent).toContain("No Results for “jeff”");
    expect(host.textContent).toContain(
      "Check the spelling or try another word.",
    );
    expect(host.textContent).not.toContain("related Saves below");
  });
});
