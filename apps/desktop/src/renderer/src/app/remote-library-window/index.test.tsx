import type { ApiSave } from "@pond/schema/api";
import type {
  RemoteLibraryApi,
  RemoteServer,
} from "@shared/remote-library-contracts";
import { act } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { RemoteLibraryWindow } from "./";

const SERVER: RemoteServer = {
  address: "http://100.64.0.2:41620",
  libraryName: "Studio",
  libraryId: "lib-1",
  version: "1.4.0",
  saveCount: 1,
};

function remoteSave(id: string, title: string, url: string): ApiSave {
  return {
    id,
    libraryId: "lib-1",
    source: "web",
    url,
    title,
    description: null,
    author: null,
    siteName: null,
    tags: [],
    folderIds: [],
    note: "Seen on the server",
    rating: null,
    favorite: false,
    kind: "link",
    status: "complete",
    savedAt: 1_700_000_000_000,
    publishedAt: null,
    deletedAt: null,
    media: { files: 0, width: null, height: null, duration: null, bytes: null },
    thumbnail: false,
    text: { caption: false, ocr: true, transcript: false },
  };
}

/** Stands in for the preload bridge, with a server holding one Save. */
function fakeApi() {
  const stored = [
    remoteSave("save-1", "Harbour lights", "https://example.com/harbour"),
  ];
  const calls: Array<string> = [];
  let connected = false;
  const api: RemoteLibraryApi = {
    state: async () =>
      connected
        ? { status: "connected", server: SERVER }
        : { status: "disconnected" },
    async connect({ address, token }) {
      calls.push(`connect ${address} ${token}`);
      if (token !== "secret") {
        return { ok: false, error: "The server didn't accept that token." };
      }
      connected = true;
      return { ok: true, server: SERVER };
    },
    async disconnect() {
      connected = false;
    },
    list: async () => ({ ok: true, saves: [...stored], hasMore: false }),
    search: async (query) => ({
      ok: true,
      saves: stored.filter((save) =>
        save.title?.toLowerCase().includes(query.toLowerCase()),
      ),
      hasMore: false,
    }),
    thumbnail: async () => null,
    text: async (id) => ({
      ok: true,
      text: {
        id,
        title: null,
        description: "",
        note: "",
        caption: "",
        ocr: "Text read from the image",
        transcript: "",
      },
    }),
    async save(url) {
      calls.push(`save ${url}`);
      stored.unshift(remoteSave("save-2", "Granite steps", url));
      return { ok: true, id: "save-2", created: true };
    },
    openUrl: async () => {},
  };
  return { api, calls };
}

let container: HTMLDivElement;
let root: Root;

async function settle() {
  for (let turn = 0; turn < 5; turn += 1) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

function field(label: string): HTMLInputElement {
  const byLabel = [...container.querySelectorAll("label")].find(
    (element) => element.textContent?.trim() === label,
  );
  const input = byLabel?.htmlFor
    ? container.querySelector<HTMLInputElement>(`[id="${byLabel.htmlFor}"]`)
    : container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
  if (!input) throw new Error(`No field labelled ${label}`);
  return input;
}

async function type(input: HTMLInputElement, value: string) {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    setter?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function submit(input: HTMLInputElement) {
  await act(async () => {
    input.form?.requestSubmit();
  });
  await settle();
}

function button(name: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find((element) =>
    element.textContent?.includes(name),
  );
  if (!found) throw new Error(`No button ${name}`);
  return found;
}

describe("Remote Library window", () => {
  beforeEach(() => {
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete window.pondRemoteLibrary;
  });

  it("connects with an address and token, then browses and saves to the server", async () => {
    const { api, calls } = fakeApi();
    window.pondRemoteLibrary = api;
    act(() => root.render(<RemoteLibraryWindow />));
    await settle();
    expect(container.textContent).toContain("Connect to Server");

    await type(field("Address"), "100.64.0.2");
    await type(field("Token"), "wrong");
    await submit(field("Token"));
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      "The server didn't accept that token.",
    );

    await type(field("Token"), "secret");
    await submit(field("Token"));
    expect(calls).toContain("connect 100.64.0.2 secret");
    expect(container.querySelector("h1")?.textContent).toBe("Studio");
    expect(container.textContent).toContain("Harbour lights");

    await act(async () => button("Harbour lights").click());
    await settle();
    const details = container.querySelector('[aria-label="Save Details"]');
    expect(details?.textContent).toContain("Seen on the server");
    expect(details?.textContent).toContain("Text read from the image");

    await type(field("Link to Save"), "example.com/steps");
    await submit(field("Link to Save"));
    expect(calls).toContain("save example.com/steps");
    expect(container.textContent).toContain(
      "Saved. The server is fetching it now.",
    );
    expect(container.textContent).toContain("Granite steps");

    await act(async () => button("Disconnect").click());
    await settle();
    expect(container.textContent).toContain("Connect to Server");
  });
});
