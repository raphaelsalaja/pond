import { describe, expect, it } from "vitest";
import type { Save } from "@/features/saves/types";
import { collectInfoRows } from "./info-rows";

function localSave(partial: Partial<Save>): Save {
  return {
    id: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    url: "pond:local/01ARZ3NDEKTSV4RRFFQ69G5FAV",
    title: "old-note",
    description: null,
    notes: null,
    source: "local",
    sourceId: "01ARZ3NDEKTSV4RRFFQ69G5FAV",
    accountId: null,
    author: null,
    mediaType: "file",
    mediaUrl: null,
    fileSize: null,
    width: null,
    height: null,
    savedAt: Date.UTC(2026, 11, 7),
    createdAt: Date.UTC(2026, 11, 7),
    deletedAt: null,
    tags: [],
    files: [],
    ...partial,
  };
}

const old = Date.UTC(2014, 2, 9, 12);

describe("collectInfoRows", () => {
  it("shows an imported file's original date as Created", () => {
    const row = collectInfoRows(
      localSave({ importedFrom: "files", publishedAt: old }),
    ).find((item) => item.id === "published");
    expect(row?.label).toBe("Created");
    expect(row?.value).toContain("2014");
  });

  it("keeps Published for dates from other libraries", () => {
    const row = collectInfoRows(
      localSave({ importedFrom: "zotero", publishedAt: old }),
    ).find((item) => item.id === "published");
    expect(row?.label).toBe("Published");
  });
});
