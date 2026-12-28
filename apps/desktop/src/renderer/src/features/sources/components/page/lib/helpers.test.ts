import { expect, it } from "vitest";
import { toFolderTableRow } from "./helpers";

const folder = {
  id: "folder-1",
  enabled: true,
  path: "/Users/me/Desktop/Screenshots",
  mode: "copy" as const,
  label: null,
  history: [],
};

it("lists a folder on disk as a local folder named after its path", () => {
  expect(toFolderTableRow(folder)).toMatchObject({
    name: "Screenshots",
    sourceLabel: "Local",
    kindLabel: "Folder",
    statusId: "active",
  });
});

it("lists an album from a link by the name it was read with", () => {
  const album = {
    ...folder,
    path: "https://photos.icloud.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
    remote: { kind: "icloud-album" as const, name: "Phone" },
  };
  expect(toFolderTableRow(album)).toMatchObject({
    name: "Phone",
    sourceLabel: "iCloud",
    kindLabel: "Album",
  });
  expect(
    toFolderTableRow({ ...album, remote: { ...album.remote, name: null } })
      .name,
  ).toBe("Shared Album");
  expect(toFolderTableRow({ ...album, label: "Mine" }).name).toBe("Mine");
});

it("shows a Drive folder that can't be read as failed, unless it is paused", () => {
  const drive = {
    ...folder,
    path: "https://drive.google.com/drive/folders/1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234",
    remote: { kind: "google-drive" as const, name: "Shots" },
    problem: "signed-out" as const,
  };
  expect(toFolderTableRow(drive)).toMatchObject({
    sourceLabel: "Google Drive",
    kindLabel: "Folder",
    statusId: "failed",
  });
  expect(toFolderTableRow({ ...drive, enabled: false }).statusId).toBe(
    "paused",
  );
});
