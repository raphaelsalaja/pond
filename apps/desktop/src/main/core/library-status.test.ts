import { describe, expect, it } from "vitest";
import { libraryStatusLine, readLibraryStatus } from "./library-status";
import type { LibraryStatus } from "./library-status";

const idle: LibraryStatus = {
  heldBy: null,
  fetches: true,
  requests: 0,
  unfinished: 0,
};

function first(heldBy: LibraryStatus["heldBy"]): string | undefined {
  return libraryStatusLine({ ...idle, heldBy }, "this computer").split(
    " · ",
  )[0];
}

function last(status: Partial<LibraryStatus>): string | undefined {
  return libraryStatusLine({ ...idle, ...status }, "this Mac").split(" · ")[2];
}

describe("libraryStatusLine", () => {
  it("says who has the Library open, whether this computer fetches and that nothing waits", () => {
    expect(libraryStatusLine({ ...idle, heldBy: "app" }, "this Mac")).toBe(
      "Open in Pond · This Mac fetches · Nothing waiting",
    );
  });

  it("names each holder", () => {
    expect(first("server")).toBe("Open in Pond server");
    expect(first("agent")).toBe("An agent is editing it");
    expect(first(null)).toBe("Not open on this computer");
  });

  it("says when this computer leaves fetching to another", () => {
    expect(libraryStatusLine({ ...idle, fetches: false }, "this Mac")).toBe(
      "Not open on this Mac · This Mac doesn't fetch · Nothing waiting",
    );
  });

  it("counts requests in the Library and Saves left unfinished here as one number", () => {
    expect(last({ requests: 1 })).toBe("1 Save waiting");
    expect(last({ requests: 2, unfinished: 3 })).toBe("5 Saves waiting");
  });

  it("counts what it can read, and says so when it can read neither", () => {
    expect(last({ requests: 2, unfinished: null })).toBe("2 Saves waiting");
    expect(last({ requests: null, unfinished: 0 })).toBe("Nothing waiting");
    expect(last({ requests: null, unfinished: null })).toBe(
      "Waiting work unknown",
    );
  });
});

describe("readLibraryStatus", () => {
  it("reads each part from its own record", async () => {
    await expect(
      readLibraryStatus({
        heldBy: () => "server",
        fetches: () => false,
        requests: async () => 2,
        unfinished: async () => 4,
      }),
    ).resolves.toEqual({
      heldBy: "server",
      fetches: false,
      requests: 2,
      unfinished: 4,
    });
  });

  it("leaves a part unknown when its record can't be read", async () => {
    await expect(
      readLibraryStatus({
        heldBy: () => null,
        fetches: () => true,
        requests: async () => {
          throw new Error("EACCES");
        },
        unfinished: async () => {
          throw new Error("index is locked");
        },
      }),
    ).resolves.toEqual({
      heldBy: null,
      fetches: true,
      requests: null,
      unfinished: null,
    });
  });
});
