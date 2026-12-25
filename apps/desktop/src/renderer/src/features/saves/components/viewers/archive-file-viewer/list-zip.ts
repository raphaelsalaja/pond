import type JSZip from "jszip";
import { z } from "zod";

export interface ZipListing {
  name: string;
  uncompressedSize: number;
}

const ZipEntrySizes = z.object({
  _data: z
    .object({ uncompressedSize: z.number().nonnegative().optional() })
    .optional(),
});

/** Smaller files are read whole. That is quick, and JSZip then checks each entry's own header too. */
const WHOLE_FILE_BYTES = 1024 ** 2;

const END_SIGNATURE = 0x06_05_4b_50;
const END_BYTES = 22;
/** The end record can be followed by a comment of up to 65,535 bytes. */
const TAIL_BYTES = END_BYTES + 0xff_ff;
const RECORD_SIGNATURE = 0x02_01_4b_50;
const RECORD_BYTES = 46;
const HEADER_SIGNATURE = 0x04_03_4b_50;
const HEADER_BYTES = 30;
/** JSZip reads sizes as signed numbers. */
const MAX_SIZE = 0x7f_ff_ff_ff;
const BACKSLASH = 0x5c;

/** Lists a ZIP's files from the directory at its end, or from the whole file when anything about it is unusual. */
export async function listZip(
  url: string,
  size: number,
): Promise<Array<ZipListing>> {
  const [{ default: Zip }, directory] = await Promise.all([
    import("jszip"),
    readZipDirectory(url, size).catch(() => null),
  ]);
  const zip = directory
    ? await Zip.loadAsync(directory).catch(() => null)
    : null;
  if (zip) return zipFiles(zip);

  const whole = await fetch(url).then((response) => response.arrayBuffer());
  return zipFiles(await Zip.loadAsync(whole));
}

function zipFiles(zip: JSZip): Array<ZipListing> {
  return Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => ({
      name: entry.name,
      uncompressedSize: ZipEntrySizes.parse(entry)._data?.uncompressedSize ?? 0,
    }));
}

/**
 * Returns a ZIP with the same directory and no file contents, so JSZip still decides every
 * name, folder, duplicate and error. Returns null when the whole file has to be read.
 */
async function readZipDirectory(
  url: string,
  size: number,
): Promise<ArrayBuffer | null> {
  if (size <= WHOLE_FILE_BYTES) return null;
  const tailStart = size - TAIL_BYTES;
  const tail = await readRange(url, tailStart, size);
  const tailView = new DataView(tail);
  let end = TAIL_BYTES - 4;
  while (end >= 0 && tailView.getUint32(end, true) !== END_SIGNATURE) end--;
  if (end < 0) return null;

  const disks = tailView.getUint32(end + 4, true);
  const countOnDisk = tailView.getUint16(end + 8, true);
  const count = tailView.getUint16(end + 10, true);
  const length = tailView.getUint32(end + 12, true);
  const start = tailView.getUint32(end + 16, true);
  const commentLength = tailView.getUint16(end + 20, true);
  if (
    disks !== 0 ||
    countOnDisk !== count ||
    start + length !== tailStart + end ||
    end + END_BYTES + commentLength !== TAIL_BYTES
  ) {
    return null;
  }

  const directory =
    start >= tailStart
      ? tail.slice(start - tailStart, end)
      : await readRange(url, start, start + length);
  /** Each record is longer than the header it needs, so the headers fit in as many bytes in front. */
  const bytes = new Uint8Array(length * 2 + END_BYTES);
  const view = new DataView(bytes.buffer);
  bytes.set(new Uint8Array(directory), length);
  view.setUint32(length * 2, END_SIGNATURE, true);
  view.setUint16(length * 2 + 8, count, true);
  view.setUint16(length * 2 + 10, count, true);
  view.setUint32(length * 2 + 12, length, true);
  view.setUint32(length * 2 + 16, length, true);

  let header = 0;
  let contentEnd = 0;
  for (let index = 0; index < count; index++) {
    const record = length + header;
    const compressedSize = view.getUint32(record + 20, true);
    const uncompressedSize = view.getUint32(record + 24, true);
    const nameLength = view.getUint16(record + 28, true);
    const name = record + RECORD_BYTES;
    const contentStart = view.getUint32(record + 42, true);
    const previousEnd = contentEnd;
    contentEnd = contentStart + HEADER_BYTES + nameLength + compressedSize;
    if (
      view.getUint32(record, true) !== RECORD_SIGNATURE ||
      uncompressedSize > MAX_SIZE ||
      contentStart < previousEnd ||
      contentEnd > start ||
      /** JSZip takes names from the headers, where some Windows tools write "/" for the directory's "\". */
      bytes.subarray(name, name + nameLength).includes(BACKSLASH)
    ) {
      return null;
    }
    view.setUint32(header, HEADER_SIGNATURE, true);
    view.setUint16(header + 26, nameLength, true);
    bytes.copyWithin(header + HEADER_BYTES, name, name + nameLength);
    view.setUint32(record + 20, 0, true);
    view.setUint32(record + 42, header, true);
    header +=
      RECORD_BYTES +
      nameLength +
      view.getUint16(record + 30, true) +
      view.getUint16(record + 32, true);
  }
  return header === length ? bytes.buffer : null;
}

async function readRange(
  url: string,
  start: number,
  end: number,
): Promise<ArrayBuffer> {
  const response = await fetch(url, {
    headers: { range: `bytes=${start}-${end - 1}` },
  });
  const bytes = response.status === 206 ? await response.arrayBuffer() : null;
  if (bytes?.byteLength !== end - start) {
    throw new Error("The file did not answer the byte range");
  }
  return bytes;
}
