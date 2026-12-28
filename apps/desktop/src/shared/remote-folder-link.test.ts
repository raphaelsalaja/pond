import { expect, it } from "vitest";
import { parseRemoteFolderLink, remoteFolderKey } from "./remote-folder-link";

const ALBUM = "0a1B2c3D4e5F6g7H8i9J0k1L2";

it("reads an iCloud Shared Album link from iOS 27 or later", () => {
  const expected = {
    target: { kind: "icloud-album", album: ALBUM, legacy: false },
    url: `https://photos.icloud.com/shared/album/${ALBUM}`,
  };
  expect(
    parseRemoteFolderLink(`https://photos.icloud.com/shared/album/${ALBUM}`),
  ).toEqual(expected);
  expect(
    parseRemoteFolderLink(` photos.icloud.com/shared/album/${ALBUM}/?x=1 `),
  ).toEqual(expected);
  expect(
    parseRemoteFolderLink(`https://www.icloud.com/photos/#/sc,${ALBUM}/`),
  ).toEqual(expected);
});

it("reads an older Shared Album's Public Website link", () => {
  const expected = {
    target: { kind: "icloud-album", album: "B0aG6XBubG3Rt2Z", legacy: true },
    url: "https://www.icloud.com/sharedalbum/#B0aG6XBubG3Rt2Z",
  };
  expect(
    parseRemoteFolderLink(
      "https://www.icloud.com/sharedalbum/#B0aG6XBubG3Rt2Z",
    ),
  ).toEqual(expected);
  expect(
    parseRemoteFolderLink(
      "https://www.icloud.com/sharedalbum/en-gb/#B0aG6XBubG3Rt2Z",
    ),
  ).toEqual(expected);
});

it("reads a Google Drive folder link however Drive writes it", () => {
  const folder = "1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234";
  const expected = {
    target: { kind: "google-drive", folder },
    url: `https://drive.google.com/drive/folders/${folder}`,
  };
  for (const link of [
    `https://drive.google.com/drive/folders/${folder}?usp=sharing`,
    `https://drive.google.com/drive/u/1/folders/${folder}`,
    `drive.google.com/open?id=${folder}`,
  ]) {
    expect(parseRemoteFolderLink(link)).toEqual(expected);
  }
});

it("refuses links that are neither", () => {
  for (const link of [
    "",
    "https://example.com/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
    "https://photos.icloud.com/shared/album/short",
    "https://drive.google.com/file/d/1AbC_dEf-GhIjKlMnOpQrStUvWxYz01234/view",
    "https://photos.icloud.com.evil.example/shared/album/0a1B2c3D4e5F6g7H8i9J0k1L2",
  ]) {
    expect(parseRemoteFolderLink(link)).toBeNull();
  }
});

it("names an album or folder the same wherever it is added from", () => {
  expect(remoteFolderKey({ kind: "google-drive", folder: "abc" })).toBe(
    "google-drive:abc",
  );
  expect(
    remoteFolderKey({ kind: "icloud-album", album: "xyz", legacy: true }),
  ).toBe("icloud-album:xyz");
});
