import type { WatchedFolder } from "@pond/schema/db";
import { describe, expect, it } from "vitest";
import {
  addWatchedFolder,
  moveWatchedFolder,
  removeWatchedFolder,
  updateWatchedFolder,
} from "./watched-folders";

const inspiration: WatchedFolder = {
  id: "folder-inspiration",
  path: "/Users/me/Desktop/Inspiration",
  enabled: true,
  mode: "copy",
};

const screenshots: WatchedFolder = {
  id: "folder-screenshots",
  path: "/Users/me/Desktop/Screenshots",
  enabled: false,
  mode: "move",
};

describe("addWatchedFolder", () => {
  it("adds after the folders already watched", () => {
    const edit = addWatchedFolder(
      [inspiration],
      screenshots.path,
      () => "folder-new",
    );
    expect(edit.folders).toEqual([
      inspiration,
      {
        id: "folder-new",
        path: screenshots.path,
        enabled: true,
        mode: "copy",
      },
    ]);
    expect(edit.result).toEqual({
      ok: true,
      id: "folder-new",
      path: screenshots.path,
    });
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
