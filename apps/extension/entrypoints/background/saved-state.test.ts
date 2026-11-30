import { describe, expect, it } from "vitest";
import { createSavedState } from "./saved-state";
import type { SaveLookupResult } from "./saved-state";

function ignoreAnswer(_result: SaveLookupResult): void {}

/** A Pond that answers from a set of saved URLs, or not at all while closed. */
function fakePond(saved: Array<string> = []) {
  const library = new Set(saved);
  const asked: Array<string> = [];
  let open = true;
  let clock = 0;
  const painted: Array<[number, boolean]> = [];
  const state = createSavedState({
    lookup: async (url): Promise<SaveLookupResult> => {
      asked.push(url);
      if (!open) return { state: "unknown" };
      return library.has(url)
        ? { state: "saved", id: `save:${url}` }
        : { state: "unsaved" };
    },
    paint: (tabId, isSaved) => {
      painted.push([tabId, isSaved]);
    },
    now: () => clock,
  });
  return {
    state,
    asked,
    painted,
    save: (url: string) => library.add(url),
    close: () => {
      open = false;
    },
    open: () => {
      open = true;
    },
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("createSavedState", () => {
  it("marks a tab whose page is already a Save", async () => {
    const pond = fakePond(["https://example.com/a"]);
    await pond.state.refresh(1, "https://example.com/a");
    await pond.state.refresh(2, "https://example.com/b");
    expect(pond.painted).toEqual([
      [1, true],
      [2, false],
    ]);
  });

  it("asks Pond once per page while the answer is fresh", async () => {
    const pond = fakePond(["https://example.com/a"]);
    await pond.state.refresh(1, "https://example.com/a");
    await pond.state.refresh(1, "https://example.com/a#comments");
    await pond.state.refresh(2, "https://example.com/a");
    expect(pond.asked).toEqual(["https://example.com/a"]);
    expect(pond.painted).toEqual([
      [1, true],
      [1, true],
      [2, true],
    ]);
  });

  it("asks again once the answer is stale", async () => {
    const pond = fakePond();
    await pond.state.refresh(1, "https://example.com/a");
    pond.save("https://example.com/a");
    pond.advance(61_000);
    await pond.state.refresh(1, "https://example.com/a");
    expect(pond.asked).toHaveLength(2);
    expect(pond.painted.at(-1)).toEqual([1, true]);
  });

  it("shares one lookup between tabs opening the same page at once", async () => {
    const pond = fakePond(["https://example.com/a"]);
    await Promise.all([
      pond.state.refresh(1, "https://example.com/a"),
      pond.state.refresh(2, "https://example.com/a"),
    ]);
    expect(pond.asked).toHaveLength(1);
  });

  it("clears pages Pond can't save without asking", async () => {
    const pond = fakePond();
    await pond.state.refresh(1, "chrome://extensions");
    await pond.state.refresh(1, undefined);
    expect(pond.asked).toEqual([]);
    expect(pond.painted).toEqual([
      [1, false],
      [1, false],
    ]);
  });

  it("stops asking a closed Pond for a while", async () => {
    const pond = fakePond(["https://example.com/a"]);
    pond.close();
    await pond.state.refresh(1, "https://example.com/a");
    await pond.state.refresh(1, "https://example.com/b");
    expect(pond.asked).toEqual(["https://example.com/a"]);
    expect(pond.painted).toEqual([
      [1, false],
      [1, false],
    ]);

    pond.open();
    pond.advance(61_000);
    await pond.state.refresh(1, "https://example.com/a");
    expect(pond.painted.at(-1)).toEqual([1, true]);
  });

  it("drops an answer for a page the tab already left", async () => {
    let answer = ignoreAnswer;
    const painted: Array<[number, boolean]> = [];
    const state = createSavedState({
      lookup: (url) =>
        url === "https://example.com/slow"
          ? new Promise((resolve) => {
              answer = resolve;
            })
          : Promise.resolve({ state: "unsaved" }),
      paint: (tabId, isSaved) => {
        painted.push([tabId, isSaved]);
      },
    });
    const slow = state.refresh(1, "https://example.com/slow");
    await state.refresh(1, "https://example.com/fast");
    answer({ state: "saved", id: "save-1" });
    await slow;
    expect(painted).toEqual([[1, false]]);
  });

  it("asks again right after a save, past the cache and a quiet Pond", async () => {
    const pond = fakePond();
    await pond.state.refresh(1, "https://example.com/a");
    pond.close();
    await pond.state.refresh(1, "https://example.com/b");
    pond.open();
    pond.save("https://example.com/a");
    await pond.state.refresh(1, "https://example.com/a", { force: true });
    expect(pond.painted.at(-1)).toEqual([1, true]);
  });
});
