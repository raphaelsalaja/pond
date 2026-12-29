import { isHTMLTag } from "@pond/ui/dom";
import type { QueryInput, QueryResult } from "@shared/query-contracts";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bridge } from "@/shared/test/pond-bridge";
import { LibrarySettings } from ".";

let libraryInfo: QueryResult<"library.info">;
let renamed: PromiseWithResolvers<QueryInput<"library.rename">>;
let libraryStatus: QueryResult<"library.status">;

describe("library settings", () => {
  let host: HTMLDivElement;
  let root: Root;

  beforeEach(async () => {
    libraryInfo = {
      path: "/Users/rafa/My Pond.pond",
      name: "My Pond",
      icon: null,
      mark: null,
      accent: "#008FFF",
    };
    renamed = Promise.withResolvers();
    libraryStatus = [
      {
        path: "/Users/rafa/My Pond.pond",
        name: "My Pond",
        active: true,
        line: "Open in Pond · This Mac fetches · 2 Saves waiting",
      },
    ];
    bridge.use({
      query: {
        "library.info": () => libraryInfo,
        "library.recent": () => [],
        "library.status": () => libraryStatus,
        "library.rename": (input) => {
          libraryInfo = { ...libraryInfo, name: input.name };
          renamed.resolve(input);
          return { ok: true, path: libraryInfo.path };
        },
      },
    });
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    await act(async () => {
      root.render(
        <QueryClientProvider client={client}>
          <LibrarySettings />
        </QueryClientProvider>,
      );
    });
    await vi.waitFor(() => {
      const customize = customizeButton();
      expect(customize.disabled).toBe(false);
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("shows the library once, with Customize as the only editor", () => {
    expect(host.textContent).toContain("My Pond");
    expect(host.textContent).toContain("/Users/rafa/My Pond.pond");
    expect(host.querySelector('[aria-label="Library Name"]')).toBeNull();
    expect(host.querySelector('[aria-label="Choose Logo"]')).toBeNull();
  });

  it("shows the open Library's status without repeating its name", async () => {
    await vi.waitFor(() => {
      expect(statusLines()).toEqual([
        "Open in Pond · This Mac fetches · 2 Saves waiting",
      ]);
    });
  });

  it("renames the library from the Customize dialog", async () => {
    await act(async () => customizeButton().click());
    const dialog = await vi.waitFor(() => {
      const found = document.querySelector('[aria-label="Customize Library"]');
      if (!found) throw new Error("Missing Customize Library dialog");
      return found;
    });
    const field = dialog.querySelector("input");
    if (!isHTMLTag(field, "input")) throw new Error("Missing Name field");
    await act(async () => {
      Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set?.call(field, "Archive");
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = [...dialog.querySelectorAll("button")].find(
      (candidate) => candidate.textContent?.trim() === "Save",
    );
    if (!save) throw new Error("Missing Save button");
    await act(async () => save.click());
    expect(await act(() => renamed.promise)).toMatchObject({ name: "Archive" });
  });
});

function customizeButton(): HTMLButtonElement {
  const button = [...document.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === "Customize",
  );
  if (!button) throw new Error("Missing Customize button");
  return button;
}

function statusLines(): Array<string> {
  return [...document.querySelectorAll("#setting-library-status p")].map(
    (line) => line.textContent ?? "",
  );
}
