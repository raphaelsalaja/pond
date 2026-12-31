import { afterEach, describe, expect, it } from "vitest";
import {
  setNoteLocked,
  lockedNotes,
} from "@/features/saves/components/viewers/text-viewer/locked-notes";
import { bridge } from "@/shared/test/pond-bridge";
import { recentFolderIds, rememberFolderDestinations } from "./recent-folders";
import { readViewPref, writeViewPref } from "./view-prefs";

describe("what a window remembers about its Library", () => {
  afterEach(() => {
    localStorage.clear();
  });

  it("is kept apart from what another Library's window remembers", () => {
    bridge.use({ libraryId: () => "first" });
    rememberFolderDestinations(["folder-in-first"]);
    setNoteLocked("note-in-first", true);
    writeViewPref("filterRules", "first-filter");
    writeViewPref("sort", "title");

    bridge.use({ libraryId: () => "second" });
    expect(recentFolderIds()).toEqual([]);
    expect(lockedNotes()).toEqual(new Set());
    expect(readViewPref("filterRules")).toBeNull();
    rememberFolderDestinations(["folder-in-second"]);
    setNoteLocked("note-in-second", true);

    /** How the Library is laid out belongs to the app, so both windows share it. */
    expect(readViewPref("sort")).toBe("title");

    bridge.use({ libraryId: () => "first" });
    expect(recentFolderIds()).toEqual(["folder-in-first"]);
    expect(lockedNotes()).toEqual(new Set(["note-in-first"]));
    expect(readViewPref("filterRules")).toBe("first-filter");
  });

  it("still reads what was stored before it was kept per Library", () => {
    bridge.use({ libraryId: () => "first" });
    localStorage.setItem("pond:recent-folder-destinations", "older-folder");
    localStorage.setItem("pond.note.locked", JSON.stringify(["older-note"]));

    expect(recentFolderIds()).toEqual(["older-folder"]);
    expect(lockedNotes()).toEqual(new Set(["older-note"]));

    rememberFolderDestinations(["newer-folder"]);
    expect(recentFolderIds()).toEqual(["newer-folder", "older-folder"]);
    expect(localStorage.getItem("pond:recent-folder-destinations")).toBe(
      "older-folder",
    );
  });
});
