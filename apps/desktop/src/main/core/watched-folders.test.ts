import type { WatchedFolder } from "@pond/schema/db";
import { describe, expect, it } from "vitest";
import {
  addRemoteFolder,
  addWatchedFolder,
  moveWatchedFolder,
  nameRemoteFolder,
  removeWatchedFolder,
  updateWatchedFolder,
} from "./watched-folders";

const inspiration: WatchedFolder = {
  id: "folder-inspiration",
  path: "/Users/me/Desktop/Inspiration",
  enabled: true,
  mode: "copy",
  label: null,
};

const screenshots: WatchedFolder = {
  id: "folder-screenshots",
  path: "/Users/me/Desktop/Screenshots",
  enabled: false,
  mode: "move",
  label: null,
};

describe("addWatchedFolder", () => {
  it("adds after the folders already watched", () => {
    const edit = addWatchedFolder([inspiration], screenshots.path, {
      makeId: () => "folder-new",
    });
    expect(edit.folders).toEqual([
      inspiration,
      {
        id: "folder-new",
        path: screenshots.path,
        enabled: true,
        mode: "copy",
        label: null,
      },
    ]);
    expect(edit.result).toEqual({
      ok: true,
      id: "folder-new",
      path: screenshots.path,
    });
  });

  it("adds a folder whose name only starts like a watched one", () => {
    const edit = addWatchedFolder([inspiration], `${inspiration.path} Old`);
    expect(edit.result).toMatchObject({ ok: true });
  });

  it("refuses a folder inside one already watched", () => {
    const desktop = { ...inspiration, path: "/Users/me/Desktop" };
    const folders = [desktop];
    const edit = addWatchedFolder(folders, "/Users/me/Desktop/Screenshots");
    expect(edit.folders).toBe(folders);
    expect(edit.result).toEqual({
      ok: false,
      reason: "inside",
      id: desktop.id,
    });
  });

  it("refuses a folder that holds one already watched", () => {
    const folders = [inspiration];
    const edit = addWatchedFolder(folders, "/Users/me/Desktop");
    expect(edit.folders).toBe(folders);
    expect(edit.result).toEqual({
      ok: false,
      reason: "contains",
      id: inspiration.id,
    });
  });

  it("refuses the library and the folders around it", () => {
    const library = "/Users/me/Pond";
    for (const path of [library, `${library}/files`, "/Users/me"]) {
      expect(addWatchedFolder([], path, { library }).result).toEqual({
        ok: false,
        reason: "library",
      });
    }
  });

  it("changes nothing for a folder already watched", () => {
    const folders = [inspiration];
    const edit = addWatchedFolder(folders, `${inspiration.path}/`);
    expect(edit.folders).toBe(folders);
    expect(edit.result).toEqual({
      ok: false,
      reason: "watched",
      id: inspiration.id,
    });
  });
});

describe("moveWatchedFolder", () => {
  it("points one folder at a new path and keeps its id and mode", () => {
    const edit = moveWatchedFolder(
      [inspiration, screenshots],
      screenshots.id,
      "/Users/me/Pictures",
    );
    expect(edit.folders).toEqual([
      inspiration,
      { ...screenshots, path: "/Users/me/Pictures", enabled: true },
    ]);
  });

  it("refuses a path inside another watched folder and keeps the old one", () => {
    const folders = [inspiration, screenshots];
    const edit = moveWatchedFolder(
      folders,
      screenshots.id,
      `${inspiration.path}/Pins`,
    );
    expect(edit.folders).toBe(folders);
    expect(edit.result).toMatchObject({ ok: false, reason: "inside" });
  });

  it("moves a folder into one of its own subfolders", () => {
    const edit = moveWatchedFolder(
      [inspiration, screenshots],
      inspiration.id,
      `${inspiration.path}/Pins`,
    );
    expect(edit.result).toMatchObject({ ok: true });
  });

  it("refuses a path another folder watches", () => {
    const folders = [inspiration, screenshots];
    const edit = moveWatchedFolder(folders, screenshots.id, inspiration.path);
    expect(edit.folders).toBe(folders);
    expect(edit.result).toMatchObject({ ok: false, reason: "watched" });
  });
});

describe("updateWatchedFolder", () => {
  it("changes only the folder named", () => {
    const edit = updateWatchedFolder(
      [inspiration, screenshots],
      inspiration.id,
      {
        mode: "move",
        enabled: false,
      },
    );
    expect(edit.folders).toEqual([
      { ...inspiration, mode: "move", enabled: false },
      screenshots,
    ]);
    expect(edit.result).toBe(true);
  });

  it("names a folder and keeps what the change leaves out", () => {
    const edit = updateWatchedFolder([screenshots], screenshots.id, {
      label: "Screens",
      mode: undefined,
    });
    expect(edit.folders).toEqual([{ ...screenshots, label: "Screens" }]);
  });

  it("reports a folder that isn't watched", () => {
    expect(updateWatchedFolder([inspiration], "gone", {}).result).toBe(false);
  });
});

describe("removeWatchedFolder", () => {
  it("removes one folder and keeps the others", () => {
    const edit = removeWatchedFolder(
      [inspiration, screenshots],
      inspiration.id,
    );
    expect(edit.folders).toEqual([screenshots]);
    expect(edit.result).toBe(true);
  });
});

const albumLink = {
  target: {
    kind: "icloud-album" as const,
    album: "0a1B2c3D4e5F6g7H8i9J0k1L2",
    legacy: false,
  },
  url: "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
};

describe("folders from a link", () => {
  it("adds an album with its link as the path and its name as read", () => {
    const edit = addRemoteFolder([inspiration], albumLink, "Screenshots", {
      makeId: () => "folder-album",
    });

    expect(edit.result).toEqual({
      ok: true,
      id: "folder-album",
      path: albumLink.url,
    });
    expect(edit.folders.at(-1)).toEqual({
      id: "folder-album",
      path: albumLink.url,
      enabled: true,
      mode: "copy",
      label: null,
      remote: { ...albumLink.target, name: "Screenshots" },
    });
  });

  it("adds nothing for an album already watched", () => {
    const { folders } = addRemoteFolder([], albumLink, null);
    const again = addRemoteFolder(folders, albumLink, "Renamed");

    expect(again.result).toMatchObject({ ok: false, reason: "watched" });
    expect(again.folders).toBe(folders);
  });

  it("doesn't count an album's link as a folder on disk", () => {
    const { folders } = addRemoteFolder([], albumLink, null);

    expect(addWatchedFolder(folders, "/Users/me/Desktop").result.ok).toBe(true);
  });

  it("keeps an album on its link when asked to change folder", () => {
    const { folders, result } = addRemoteFolder([], albumLink, null);
    if (!result.ok) throw new Error("Album was not added");

    const moved = moveWatchedFolder(folders, result.id, "/Users/me/Desktop");

    expect(moved.result).toEqual({ ok: false, reason: "missing" });
    expect(moved.folders).toBe(folders);
  });

  it("keeps the name an album was last read with", () => {
    const { folders, result } = addRemoteFolder([], albumLink, "Old");
    if (!result.ok) throw new Error("Album was not added");

    const renamed = nameRemoteFolder(folders, result.id, "New");
    expect(renamed.folders[0]?.remote?.name).toBe("New");
    expect(nameRemoteFolder(renamed.folders, result.id, "New").result).toBe(
      false,
    );
    expect(nameRemoteFolder(renamed.folders, result.id, null).result).toBe(
      false,
    );
  });
});
