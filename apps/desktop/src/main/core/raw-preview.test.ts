import { expect, it } from "vitest";
import { extractRawPreviewJpeg } from "./raw-preview";

it("returns the trailing JPEG in a fake RAW container", () => {
  const jpeg = Buffer.from(
    `ffd8ffe000104a46494600010100000100010000${"ff".repeat(4096)}ffd9`,
    "hex",
  );
  const container = Buffer.concat([Buffer.from("CFA0"), jpeg]);
  const preview = extractRawPreviewJpeg(container);
  expect(preview?.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(
    true,
  );
  expect(preview?.subarray(-2).equals(Buffer.from([0xff, 0xd9]))).toBe(true);
});

it("returns null when no JPEG is present", () => {
  expect(extractRawPreviewJpeg(Buffer.from("not-an-image"))).toBeNull();
});

const start = Buffer.from([0xff, 0xd8, 0xff, 0xe0]);
const end = Buffer.from([0xff, 0xd9]);
const jpegOf = (fill: number, bytes: number) =>
  Buffer.concat([start, Buffer.alloc(bytes, fill), end]);

it("picks the last JPEG that is large enough to be a preview", () => {
  const container = Buffer.concat([
    Buffer.from("header"),
    jpegOf(1, 9000),
    Buffer.from("sensor"),
    jpegOf(2, 5000),
    jpegOf(3, 100),
  ]);
  expect(extractRawPreviewJpeg(container)).toEqual(jpegOf(2, 5000));
});

it("isn't misled by single marker bytes or an unfinished JPEG", () => {
  const noise = Buffer.from([0xd8, 0xff, 0xff, 0xd8, 0x00, 0xd9, 0xff]);
  const container = Buffer.concat([
    noise,
    jpegOf(1, 5000),
    noise,
    start,
    Buffer.alloc(5000, 0xff),
  ]);
  expect(extractRawPreviewJpeg(container)).toEqual(jpegOf(1, 5000));
});
