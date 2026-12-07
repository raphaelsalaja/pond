import { beforeAll, describe, expect, it, vi } from "vitest";
import { flushOpenFiles, queueOpenFile } from "./open-files";

function fakeWindow(loading: boolean) {
  const awaited: Array<string> = [];
  const webContents = {
    isLoading: () => loading,
    send: vi.fn(),
    once: (event: "did-finish-load", listener: () => void) => {
      awaited.push(event);
      listener();
    },
  };
  const win = { isDestroyed: () => false, webContents };
  return { win, webContents, awaited };
}

function libraryWindow() {
  const opened = { count: 0 };
  const openLibraryWindow = async () => {
    opened.count += 1;
  };
  return { opened, openLibraryWindow };
}

describe("flushOpenFiles", () => {
  /** flushOpenFiles imports Markdown routing lazily, and that import alone can outlast a test's timeout on a busy runner. */
  beforeAll(async () => {
    await Promise.all([
      import("./core/open-file-routing"),
      import("./core/open-file-markdown"),
    ]);
  }, 30_000);

  it("sends every queued file as one batch and skips Libraries", async () => {
    const { win, webContents } = fakeWindow(false);
    const { opened, openLibraryWindow } = libraryWindow();
    queueOpenFile("/tmp/a.png");
    queueOpenFile("/tmp/Archive.pond");
    queueOpenFile("/tmp/b.pdf");
    await flushOpenFiles({
      openLibraryWindow,
      getMainWindow: () => win,
      locateSave: () => null,
    });
    expect(opened.count).toBe(1);
    expect(webContents.send).toHaveBeenCalledExactlyOnceWith(
      "pond:open-files",
      { importPaths: ["/tmp/a.png", "/tmp/b.pdf"], failedMarkdown: 0 },
    );

    await flushOpenFiles({
      openLibraryWindow,
      getMainWindow: () => win,
      locateSave: () => null,
    });
    expect(opened.count).toBe(1);
  });

  it("waits for a loading window before sending", async () => {
    const { win, webContents, awaited } = fakeWindow(true);
    queueOpenFile("/tmp/a.png");
    await flushOpenFiles({
      openLibraryWindow: async () => {},
      getMainWindow: () => win,
      locateSave: () => null,
    });
    expect(awaited).toEqual(["did-finish-load"]);
    expect(webContents.send).toHaveBeenCalledOnce();
  });

  it("does not open a window when only a Library was dropped", async () => {
    const { opened, openLibraryWindow } = libraryWindow();
    queueOpenFile("/tmp/Archive.pond");
    await flushOpenFiles({
      openLibraryWindow,
      getMainWindow: () => null,
      locateSave: () => null,
    });
    expect(opened.count).toBe(0);
  });
});
