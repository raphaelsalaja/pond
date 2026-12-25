import JSZip from "jszip";
import { afterEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { listZip } from "./list-zip";

const encode = (text: string) => new TextEncoder().encode(text);
const MB = 1024 ** 2;

interface Entry {
  name: string;
  /** The name's bytes, when they are not UTF-8. */
  nameBytes?: Uint8Array;
  /** The name in the entry's own header, when it differs from the directory's. */
  headerName?: string;
  flags?: number;
  method?: number;
  bytes?: number;
  uncompressedSize?: number;
  attributes?: number;
  madeBy?: number;
  extra?: Uint8Array;
  headerSignature?: number;
  /** Where the directory says the entry starts, when that is wrong. */
  start?: number;
}

const block = (size: number, fields: Array<[number, number, number]>) => {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  for (const [offset, width, value] of fields) {
    if (width === 2) view.setUint16(offset, value, true);
    else view.setUint32(offset, value, true);
  }
  return bytes;
};

/** Every file starts with an entry big enough that the ZIP isn't read whole for being small. */
function zipBytes(
  added: Array<Entry>,
  {
    comment = "",
    end = {},
    lead = [{ name: "lead.bin", bytes: MB }],
  }: {
    comment?: string;
    end?: Record<number, number>;
    lead?: Array<Entry>;
  } = {},
): Uint8Array<ArrayBuffer> {
  const headers: Array<Uint8Array> = [];
  const records: Array<Uint8Array> = [];
  let offset = 0;
  for (const entry of [...lead, ...added]) {
    const name = entry.nameBytes ?? encode(entry.name);
    const headerName = entry.headerName ? encode(entry.headerName) : name;
    const extra = entry.extra ?? new Uint8Array();
    const data = new Uint8Array(entry.bytes ?? 3);
    records.push(
      block(46, [
        [0, 4, 0x02_01_4b_50],
        [4, 2, entry.madeBy ?? 20],
        [8, 2, entry.flags ?? 0],
        [10, 2, entry.method ?? 0],
        [20, 4, data.length],
        [24, 4, entry.uncompressedSize ?? data.length],
        [28, 2, name.length],
        [30, 2, extra.length],
        [38, 4, entry.attributes ?? 0],
        [42, 4, entry.start ?? offset],
      ]),
      name,
      extra,
    );
    const header = block(30, [
      [0, 4, entry.headerSignature ?? 0x04_03_4b_50],
      [26, 2, headerName.length],
    ]);
    headers.push(header, headerName, data);
    offset += header.length + headerName.length + data.length;
  }
  const length = records.reduce((total, part) => total + part.length, 0);
  const count = added.length + lead.length;
  const tail = block(22, [
    [0, 4, 0x06_05_4b_50],
    [8, 2, count],
    [10, 2, count],
    [12, 4, length],
    [16, 4, offset],
    [20, 2, encode(comment).length],
    ...Object.entries(end).map(([at, value]): [number, number, number] => [
      Number(at),
      2,
      value,
    ]),
  ]);
  return join(...headers, ...records, tail, encode(comment));
}

function join(...parts: Array<Uint8Array>): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(
    parts.reduce((total, part) => total + part.length, 0),
  );
  let at = 0;
  for (const part of parts) {
    bytes.set(part, at);
    at += part.length;
  }
  return bytes;
}

const crc32 = (bytes: Uint8Array) => {
  let crc = -1;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xed_b8_83_20 : 0);
    }
  }
  return ~crc >>> 0;
};

/** The Info-ZIP field that holds a UTF-8 name next to one in an old code page. */
function unicodePath(name: Uint8Array, path: string): Uint8Array {
  const text = encode(path);
  const field = block(9, [
    [0, 2, 0x70_75],
    [2, 2, text.length + 5],
    [5, 4, crc32(name)],
  ]);
  field[4] = 1;
  return join(field, text);
}

const EntrySizes = z.object({
  _data: z
    .object({ uncompressedSize: z.number().nonnegative().optional() })
    .optional(),
});

/** What the viewer listed when it always gave JSZip the whole file. */
async function listWhole(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(bytes);
  return Object.values(zip.files)
    .filter((entry) => !entry.dir)
    .map((entry) => ({
      name: entry.name,
      uncompressedSize: EntrySizes.parse(entry)._data?.uncompressedSize ?? 0,
    }));
}

/** Keeps the error, so both ways can be compared when they fail too. */
async function settle<T>(list: Promise<T>) {
  const [result] = await Promise.allSettled([list]);
  return result;
}

/** Lists the file and counts the bytes asked for. */
async function open(bytes: Uint8Array<ArrayBuffer>, size = bytes.length) {
  const url = URL.createObjectURL(new Blob([bytes]));
  const fetched = vi.spyOn(globalThis, "fetch");
  const result = await settle(listZip(url, size));
  const read = fetched.mock.calls.map(([, init]) => {
    const range = new Headers(init?.headers).get("range");
    if (!range) return bytes.length;
    const [start, end] = range.replace("bytes=", "").split("-").map(Number);
    return (end ?? 0) - (start ?? 0) + 1;
  });
  URL.revokeObjectURL(url);
  return {
    result,
    whole: read.includes(bytes.length),
    read: read.reduce((total, part) => total + part, 0),
  };
}

afterEach(() => vi.restoreAllMocks());

const latin1 = Uint8Array.of(0x64, 0xed, 0x61, 0x2e, 0x74, 0x78, 0x74);

it.each<[string, Uint8Array<ArrayBuffer>]>([
  [
    "duplicate names",
    zipBytes([
      { name: "a.txt", bytes: 1 },
      { name: "b.txt" },
      { name: "a.txt", bytes: 9 },
      { name: "10" },
      { name: "2" },
      { name: "__proto__" },
    ]),
  ],
  [
    "paths that leave the folder",
    zipBytes([
      { name: "../up.txt" },
      { name: "a/../../b.txt" },
      { name: "/etc/hosts" },
      { name: "./c//d.txt" },
      { name: "C:/e.txt" },
      { name: ".." },
    ]),
  ],
  [
    "accents with and without the UTF-8 flag",
    zipBytes([
      { name: "día.txt", flags: 0x8_00 },
      { name: "día 2.txt" },
      { name: "日本語 🎉.txt", flags: 0x8_00 },
      { name: "", nameBytes: latin1 },
      { name: "", nameBytes: Uint8Array.of(...latin1, 0xe3), flags: 0x8_00 },
      {
        name: "",
        nameBytes: latin1,
        extra: unicodePath(latin1, "unicode día.txt"),
      },
      {
        name: "",
        nameBytes: latin1,
        extra: unicodePath(encode("stale"), "stale.txt"),
      },
    ]),
  ],
  [
    "folders by name and by flag",
    zipBytes([
      { name: "a/", bytes: 0 },
      { name: "b", bytes: 0, attributes: 0x10 },
      { name: "d/e.txt" },
      { name: "empty.txt", bytes: 0 },
    ]),
  ],
  [
    "folders only",
    zipBytes([{ name: "b/", bytes: 0 }], {
      lead: [{ name: "a/", bytes: MB }],
    }),
  ],
  [
    "a long comment",
    zipBytes([{ name: "a" }], { comment: "x".repeat(65_535) }),
  ],
  [
    "more names than the first read holds",
    zipBytes(
      Array.from({ length: 2000 }, (_, index) => ({
        name: `Shoot/IMG_${index}.jpg`,
        bytes: index,
      })),
    ),
  ],
])("lists %s from the directory as JSZip does", async (_, bytes) => {
  const { result, whole } = await open(bytes);
  expect(result).toEqual(await settle(listWhole(bytes)));
  expect(result.status).toBe("fulfilled");
  expect(whole).toBe(false);
});

it("lists what JSZip itself writes", async () => {
  for (const platform of ["DOS", "UNIX"] as const) {
    const bytes = await new JSZip()
      .file("lead.bin", new Uint8Array(MB))
      .file("a/día.txt", "hello".repeat(500), { compression: "DEFLATE" })
      .file("b.txt", "x", { comment: "note" })
      .generateAsync({
        type: "arraybuffer",
        platform,
        streamFiles: true,
        comment: "all",
      })
      .then((buffer) => new Uint8Array(buffer));
    const { result, whole } = await open(bytes);
    expect(result).toEqual(await settle(listWhole(bytes)));
    expect(whole).toBe(false);
  }
});

const plain = zipBytes([{ name: "a.txt" }]);

it.each<[string, Uint8Array<ArrayBuffer>]>([
  ["an encrypted ZIP", zipBytes([{ name: "a.txt", flags: 1 }])],
  ["an unknown compression", zipBytes([{ name: "a.txt", method: 14 }])],
  ["a file cut short", plain.slice(0, -40)],
  ["a file cut inside its end record", plain.slice(0, -4)],
  ["a hole in the middle", join(plain.slice(0, 500), plain.slice(900))],
  [
    "a folder only its Unix mode marks",
    zipBytes([{ name: "c", madeBy: 0x3_14, attributes: 0x41_ed_00_00 }]),
  ],
  ["bytes in front", join(encode("#!/bin/sh"), plain)],
  ["bytes behind", join(plain, encode("more"))],
  ["a file that isn't a ZIP", new Uint8Array(2 * MB)],
  ["ZIP64 markers", zipBytes([], { end: { 8: 0xff_ff, 10: 0xff_ff } })],
  ["several disks", zipBytes([], { end: { 4: 1, 6: 1 } })],
  ["a count that is too high", zipBytes([{ name: "a" }], { end: { 10: 9 } })],
  ["a count that is too low", zipBytes([{ name: "a" }], { end: { 10: 1 } })],
  ["an entry that starts elsewhere", zipBytes([{ name: "a", start: 5 }])],
  ["an entry past the end", zipBytes([{ name: "a", start: 9 * MB }])],
  ["a directory that starts elsewhere", zipBytes([], { end: { 16: 7 } })],
  [
    "an end record in the comment",
    zipBytes([], { comment: "xPK\u0005\u0006" }),
  ],
  [
    "a size no signed number holds",
    zipBytes([{ name: "a", uncompressedSize: 0xf0_00_00_00 }]),
  ],
  [
    "backslashes only the directory has",
    zipBytes([{ name: String.raw`a\b.txt`, headerName: "a/b.txt" }]),
  ],
  ["backslashes", zipBytes([{ name: String.raw`a\b.txt` }])],
])("reads the whole file for %s", async (_, bytes) => {
  const { result, whole } = await open(bytes);
  expect(result).toEqual(await settle(listWhole(bytes)));
  expect(whole).toBe(true);
});

it("reads small files whole", async () => {
  for (const bytes of [
    zipBytes([], { lead: [] }),
    zipBytes([{ name: "a", headerSignature: 0 }], { lead: [] }),
    encode("no"),
  ]) {
    const { result, whole } = await open(bytes);
    expect(result).toEqual(await settle(listWhole(bytes)));
    expect(whole).toBe(true);
  }
});

it("reads the whole file when its size has changed since it was saved", async () => {
  for (const change of [-5, 5]) {
    const { result, whole } = await open(plain, plain.length + change);
    expect(result).toEqual(await settle(listWhole(plain)));
    expect(whole).toBe(true);
  }
});

it("reads the whole file when byte ranges are not answered", async () => {
  /** A data URL always answers with everything. */
  const url = `data:application/zip;base64,${Buffer.from(plain).toString("base64")}`;
  expect(await listZip(url, plain.length)).toEqual(await listWhole(plain));
});

it("fails as before when the file is gone", async () => {
  const url = URL.createObjectURL(new Blob([plain]));
  URL.revokeObjectURL(url);
  expect(await settle(listZip(url, plain.length))).toEqual(
    await settle(fetch(url)),
  );
});

it("reads only the end of a large ZIP", async () => {
  const bytes = zipBytes([{ name: "a.txt" }], {
    lead: [{ name: "film.mov", bytes: 20 * MB }],
  });
  const { result, read } = await open(bytes);
  expect(result).toEqual({
    status: "fulfilled",
    value: [
      { name: "film.mov", uncompressedSize: 20 * MB },
      { name: "a.txt", uncompressedSize: 3 },
    ],
  });
  expect(read).toBeLessThan(70_000);
});
