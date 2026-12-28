import { Dialog } from "@pond/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pickWatchedFolder } from "@/features/sources/lib/watched-folder";
import {
  watchedFolderFlow,
  watchedFolderRevision,
} from "@/features/sources/state/watched-folder-flow";
import { toastManager } from "@/shared/lib/toast";
import { menuLabels } from "@/shared/test/menu-labels";
import { bridge } from "@/shared/test/pond-bridge";
import { buildFolderMenu, buildFolderRows } from "./folder-menu";

function noop() {}

function deleteCheckbox(mode: "copy" | "move") {
  return buildFolderMenu(
    {
      id: "folder-png",
      name: "PNG",
      path: "/Users/me/PNG",
      imported: 200,
      watching: true,
      mode,
    },
    noop,
  )
    .flatMap((item) => (item.type === "group" ? item.items : []))
    .find((item) => item.type === "checkbox");
}

describe("buildFolderMenu", () => {
  it("offers pause while watching and resume when off", () => {
    const target = {
      id: "folder-png",
      name: "PNG",
      path: "/Users/me/PNG",
      imported: 200,
      watching: true,
      mode: "copy" as const,
    };
    expect(menuLabels(buildFolderMenu(target, () => {}))).toEqual([
      "Reveal in Finder",
      "Change Folder",
      "Show Saved Items",
      "Copy Folder Path",
      "Copy Connection ID",
      "Pause Watching",
      "Stop Watching",
      "Delete After Import",
    ]);
    expect(
      menuLabels(buildFolderMenu({ ...target, watching: false }, () => {})),
    ).toContain("Resume Watching");
  });

  it("copies the folder's path", async () => {
    const copied = Promise.withResolvers<void>();
    bridge.use({
      query: {
        "clipboard.writeText": () => {
          copied.resolve();
          return { ok: true };
        },
      },
    });
    const copy = buildFolderMenu(
      {
        id: "folder-png",
        name: "PNG",
        path: "/Users/me/PNG",
        imported: 200,
        watching: true,
        mode: "copy",
      },
      noop,
    )
      .flatMap((item) => (item.type === "group" ? item.items : []))
      .find((item) => "label" in item && item.label === "Copy Folder Path");
    if (!copy || !("onClick" in copy)) throw new Error("Missing copy");
    copy.onClick?.();
    await copied.promise;
    expect(window.pond.query).toHaveBeenCalledWith("clipboard.writeText", {
      text: "/Users/me/PNG",
    });
  });

  it("pauses the folder and refreshes", async () => {
    bridge.use({ query: { "autoImport.set": () => ({ ok: true }) } });
    const changed = Promise.withResolvers<void>();
    const pause = buildFolderMenu(
      {
        id: "folder-png",
        name: "PNG",
        path: "/Users/me/PNG",
        imported: 200,
        watching: true,
        mode: "copy",
      },
      () => changed.resolve(),
    )
      .flatMap((item) => (item.type === "group" ? item.items : []))
      .find((item) => "label" in item && item.label === "Pause Watching");
    if (!pause || !("onClick" in pause)) {
      throw new Error("Missing pause");
    }
    pause.onClick?.();
    await changed.promise;
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.set", {
      id: "folder-png",
      enabled: false,
    });
  });

  it("stops watching only the folder it was opened on", async () => {
    bridge.use({ query: { "autoImport.remove": () => ({ ok: true }) } });
    const confirm = vi.spyOn(Dialog, "confirm");
    const stop = buildFolderMenu(
      {
        id: "folder-png",
        name: "PNG",
        path: "/Users/me/PNG",
        imported: 200,
        watching: true,
        mode: "copy",
      },
      noop,
    )
      .flatMap((item) => (item.type === "group" ? item.items : []))
      .find((item) => "label" in item && item.label === "Stop Watching");
    if (!stop || !("onClick" in stop)) {
      throw new Error("Missing stop");
    }
    stop.onClick?.();
    const options = confirm.mock.calls[0]?.[0];
    if (!options) {
      throw new Error("Missing confirmation");
    }
    await options.onConfirm({ checked: false });
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.remove", {
      id: "folder-png",
    });
    confirm.mockRestore();
  });

  it("checks delete after import in move mode and confirms turning it on", () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    expect(deleteCheckbox("move")).toMatchObject({ checked: true });
    const item = deleteCheckbox("copy");
    if (item?.type !== "checkbox") {
      throw new Error("Missing checkbox");
    }
    expect(item.checked).toBe(false);
    item.onCheckedChange?.(true);
    expect(confirm).toHaveBeenCalledWith(
      expect.objectContaining({ title: "Delete After Import" }),
    );
    confirm.mockRestore();
  });
});

describe("buildFolderRows", () => {
  const target = {
    id: "folder-png",
    name: "PNG",
    path: "/Users/raphael/PNG",
    imported: 200,
    watching: true,
  };

  function deleteAfterImport(mode: "copy" | "move", onChanged = () => {}) {
    const row = buildFolderRows({ ...target, mode }, onChanged).profile.find(
      (item) => item.id === "delete-after-import",
    );
    if (!row) {
      throw new Error("Missing delete after import row");
    }
    return row;
  }

  beforeEach(() => {
    bridge.use({ query: { "autoImport.set": () => ({ ok: true }) } });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows delete after import as a switch that follows the mode", () => {
    expect(deleteAfterImport("copy")).toMatchObject({
      actions: [],
      toggle: { checked: false },
    });
    expect(deleteAfterImport("move").toggle?.checked).toBe(true);
  });

  it("confirms before deleting imported files from the folder", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const onChanged = vi.fn();
    deleteAfterImport("copy", onChanged).toggle?.onCheckedChange(true);
    expect(window.pond.query).not.toHaveBeenCalled();
    const options = confirm.mock.calls[0]?.[0];
    if (!options) {
      throw new Error("Missing confirmation");
    }
    await options.onConfirm({ checked: false });
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.set", {
      id: "folder-png",
      mode: "move",
    });
    expect(onChanged).toHaveBeenCalled();
  });

  it("turns delete after import off without confirming", async () => {
    const confirm = vi.spyOn(Dialog, "confirm");
    const changed = Promise.withResolvers<void>();
    deleteAfterImport("move", () => changed.resolve()).toggle?.onCheckedChange(
      false,
    );
    await changed.promise;
    expect(confirm).not.toHaveBeenCalled();
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.set", {
      id: "folder-png",
      mode: "copy",
    });
  });
});

describe("pickWatchedFolder", () => {
  beforeEach(() => {
    watchedFolderFlow.clear();
  });

  afterEach(() => {
    watchedFolderFlow.clear();
  });

  it("ignores a cancelled picker", async () => {
    bridge.use({
      query: {
        "autoImport.pickFolder": () => ({ ok: false, reason: "cancelled" }),
      },
    });
    await pickWatchedFolder();
    expect(watchedFolderRevision()).toBe(0);
  });

  it("refreshes after choosing a folder", async () => {
    bridge.use({
      query: {
        "autoImport.pickFolder": () => ({
          ok: true,
          id: "folder-inbox",
          path: "/Users/raphael/Inbox",
        }),
      },
    });
    await pickWatchedFolder();
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.pickFolder", {});
    expect(watchedFolderRevision()).toBe(1);
  });

  it("changes the path of the folder it was given", async () => {
    bridge.use({
      query: {
        "autoImport.pickFolder": () => ({
          ok: true,
          id: "folder-inbox",
          path: "/Users/raphael/Elsewhere",
        }),
      },
    });
    await pickWatchedFolder("folder-inbox");
    expect(window.pond.query).toHaveBeenCalledWith("autoImport.pickFolder", {
      id: "folder-inbox",
    });
  });

  it.each([
    ["watched", "Pond already watches that folder."],
    ["inside", "That folder is inside one Pond already watches."],
    ["contains", "That folder holds one Pond already watches."],
    ["library", "Pond can't watch its own library folder."],
  ] as const)(
    "leaves the list alone and says why it refused: %s",
    async (reason, title) => {
      bridge.use({
        query: {
          "autoImport.pickFolder": () => ({ ok: false, reason }),
        },
      });
      const add = vi.spyOn(toastManager, "add");
      try {
        await pickWatchedFolder();
        expect(watchedFolderRevision()).toBe(0);
        expect(add).toHaveBeenCalledWith(expect.objectContaining({ title }));
      } finally {
        add.mockRestore();
      }
    },
  );
});

describe("a folder from a link", () => {
  const album = {
    id: "folder-album",
    name: "Screenshots",
    path: "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
    imported: 12,
    watching: true,
    mode: "copy" as const,
    remote: "icloud-album" as const,
  };

  it("opens and copies its link, and has no folder on disk to change or empty", () => {
    expect(menuLabels(buildFolderMenu(album, noop))).toEqual([
      "Open Link",
      "Show Saved Items",
      "Copy Link",
      "Copy Connection ID",
      "Pause Watching",
      "Stop Watching",
    ]);
    const rows = buildFolderRows(album, noop);
    expect(rows.kind).toBe("Album");
    expect(rows.profile.map((row) => row.title)).toEqual(["Link"]);
    expect(rows.profile[0]?.value).toBe(album.path);
  });

  it("says why it stopped and offers to sign in again when Google signed out", () => {
    const drive = {
      ...album,
      path: "https://drive.google.com/drive/folders/1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234",
      remote: "google-drive" as const,
      problem: "signed-out" as const,
    };
    expect(menuLabels(buildFolderMenu(drive, noop))).toContain("Sign In Again");
    const [problem] = buildFolderRows(drive, noop).connection;
    expect(problem).toMatchObject({
      title: "Failed",
      description: "Google signed Pond out. Sign in again to keep importing.",
    });
    expect(problem?.actions.map((action) => action.label)).toEqual([
      "Sign In Again",
    ]);
    expect(
      buildFolderRows({ ...album, problem: "not-public" }, noop).connection[0]
        ?.actions,
    ).toEqual([]);
  });
});
