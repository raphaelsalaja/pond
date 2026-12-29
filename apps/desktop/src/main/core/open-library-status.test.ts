import { describe, expect, it } from "vitest";
import type { LibraryStatus } from "./library-status";
import { listLibraryStatus } from "./open-library-status";

const status = (overrides: Partial<LibraryStatus> = {}): LibraryStatus => ({
  heldBy: null,
  fetches: true,
  requests: 0,
  unfinished: null,
  ...overrides,
});

const library = (
  name: string,
  overrides: { active?: boolean; available?: boolean } = {},
) => ({
  path: `/Libraries/${name}.pond`,
  name,
  active: false,
  available: true,
  ...overrides,
});

describe("listLibraryStatus", () => {
  it("gives one line per Library, the open one first", async () => {
    const lines = await listLibraryStatus(
      [library("Archive"), library("My Pond", { active: true })],
      {
        fetches: async () => true,
        open: async () => status({ heldBy: "app", unfinished: 2 }),
        closed: async () => status({ requests: 1 }),
      },
      "this Mac",
    );
    expect(lines).toEqual([
      {
        path: "/Libraries/My Pond.pond",
        name: "My Pond",
        active: true,
        line: "Open in Pond · This Mac fetches · 2 Saves waiting",
      },
      {
        path: "/Libraries/Archive.pond",
        name: "Archive",
        active: false,
        line: "Not open on this Mac · This Mac fetches · 1 Save waiting",
      },
    ]);
  });

  it("reads a closed Library with this computer's fetching switch", async () => {
    const asked: Array<[string, boolean]> = [];
    await listLibraryStatus(
      [library("Archive")],
      {
        fetches: async () => false,
        open: async () => status(),
        closed: async (root, fetches) => {
          asked.push([root, fetches]);
          return status({ fetches });
        },
      },
      "this Mac",
    );
    expect(asked).toEqual([["/Libraries/Archive.pond", false]]);
  });

  it("leaves out a Library that is unavailable or can't be read", async () => {
    const lines = await listLibraryStatus(
      [
        library("Offline", { available: false }),
        library("Broken"),
        library("My Pond", { active: true }),
      ],
      {
        fetches: async () => true,
        open: async () => status({ heldBy: "app" }),
        closed: async () => {
          throw new Error("metadata unreadable");
        },
      },
      "this Mac",
    );
    expect(lines.map((entry) => entry.name)).toEqual(["My Pond"]);
  });
});
