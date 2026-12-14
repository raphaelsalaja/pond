import { createHash } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  mkdir,
  readdir,
  readFile,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { LibraryKeys } from "./crypto";
import { createSyncEngine } from "./engine";
import { createNodeFiles } from "./files";
import { createRemoteLibrary, openRemoteLibrary } from "./library";
import type { Json } from "./merge";
import { parseJson } from "./merge";
import type { MemoryRemote } from "./remote";
import { createMemoryRemote } from "./remote";
import { createMemoryStateStore } from "./state";

/**
 * A small synced Library, dumped object by object, that other implementations
 * such as the iOS app read and check against `expected.json`. It holds a JSON
 * file edited on two devices, a note edited on two devices, a deleted Save, a
 * file cut into chunks and a snapshot. Run with `POND_SYNC_WRITE_VECTORS=1` to
 * write it again after a deliberate format change.
 */
const ROOT = join(import.meta.dirname, "..", "test-vectors", "bucket-v1");
const OBJECTS = join(ROOT, "objects");
const EXPECTED = join(ROOT, "expected.json");

const PASSWORD = "fixture password";
const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };
const STUDIO = "a".repeat(32);
const LAPTOP = "b".repeat(32);
const READER = "c".repeat(32);
const CONFLICT_MARK = " (conflict from ";

interface ExpectedFile {
  sha256: string;
  /** Present for `.json` files, which other implementations compare as values, since key order may differ. */
  json?: Json;
}

interface Expected {
  password: string;
  recoveryCode: string;
  libraryId: string;
  devices: Record<string, string>;
  /** Every file a fresh device ends up with, except conflict copies. */
  files: Record<string, ExpectedFile>;
  conflictCopies: Array<string>;
}

const roots: Array<string> = [];

afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

function device(
  id: string,
  name: string,
  remote: MemoryRemote,
  keys: LibraryKeys,
) {
  const root = mkdtempSync(join(tmpdir(), `pond-fixture-${name}-`));
  roots.push(root);
  const state = createMemoryStateStore();
  state.setMeta("device", id);
  const engine = createSyncEngine({
    remote,
    files: createNodeFiles(root),
    state,
    keys,
    deviceName: name,
    chunkBytes: 16 * 1024,
    snapshotEvery: 2,
    discoverEvery: 1,
    now: () => 1_700_000_000_000,
  });
  return {
    root,
    sync: () => engine.sync(),
    async write(path: string, content: string | Uint8Array, mtimeMs: number) {
      const file = join(root, path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
      await utimes(file, mtimeMs / 1000, mtimeMs / 1000);
    },
    async remove(path: string) {
      await rm(join(root, path), { recursive: true, force: true });
    },
  };
}

/** 40 KiB of fixed bytes, so the file is cut into three chunks. */
function original(): Uint8Array {
  const out = new Uint8Array(40 * 1024);
  let block = createHash("sha256").update("pond fixture").digest();
  for (let offset = 0; offset < out.length; offset += block.length) {
    out.set(block.subarray(0, out.length - offset), offset);
    block = createHash("sha256").update(block).digest();
  }
  return out;
}

const info = (fields: Record<string, Json>) =>
  `${JSON.stringify({ schema: 4, ...fields }, null, 2)}\n`;

async function build(): Promise<{ remote: MemoryRemote; expected: Expected }> {
  const remote = createMemoryRemote();
  const created = await createRemoteLibrary(
    remote,
    "fixture-library",
    PASSWORD,
    FAST_KDF,
  );
  const studio = device(STUDIO, "Studio", remote, created.keys);
  const laptop = device(LAPTOP, "Laptop", remote, created.keys);

  await studio.write(
    "metadata.json",
    `${JSON.stringify({ id: "fixture-library" }, null, 2)}\n`,
    1000,
  );
  await studio.write(
    "items/s1.info/info.json",
    info({
      id: "s1",
      title: "Tidepool",
      tags: ["sea"],
      savedAt: "2026-01-01T00:00:00.000Z",
      files: [{ kind: "original", path: "original.bin", sha256: "", size: 0 }],
    }),
    1000,
  );
  await studio.write("items/s1.info/original.bin", original(), 1000);
  await studio.write(
    "items/s2.info/info.json",
    info({ id: "s2", title: "Dune" }),
    1000,
  );
  await studio.write("items/s2.info/note.md", "Sand.\n", 1000);
  await studio.write("items/s3.info/info.json", info({ id: "s3" }), 1000);
  await studio.write("items/s3.info/note.md", "First draft.\n", 1000);
  await studio.sync();
  await laptop.sync();

  await studio.write(
    "items/s1.info/info.json",
    info({
      id: "s1",
      title: "Tidepool at Dusk",
      tags: ["sea"],
      savedAt: "2026-01-01T00:00:00.000Z",
      files: [{ kind: "original", path: "original.bin", sha256: "", size: 0 }],
    }),
    2000,
  );
  await laptop.write(
    "items/s1.info/info.json",
    info({
      id: "s1",
      title: "Tidepool",
      tags: ["sea", "blue"],
      savedAt: "2026-01-01T00:00:00.000Z",
      files: [{ kind: "original", path: "original.bin", sha256: "", size: 0 }],
    }),
    3000,
  );
  await studio.write("items/s3.info/note.md", "From the studio.\n", 2000);
  await laptop.write("items/s3.info/note.md", "From the laptop.\n", 3000);
  await laptop.remove("items/s2.info");
  await studio.sync();
  await laptop.sync();
  await studio.sync();

  const expected = await read(remote, PASSWORD);
  return {
    remote,
    expected: { ...expected, recoveryCode: created.recoveryCode },
  };
}

/** Syncs a new device from the bucket and records what it ends up with. */
async function read(
  remote: MemoryRemote,
  password: string,
): Promise<Omit<Expected, "recoveryCode">> {
  const opened = await openRemoteLibrary(remote, password);
  const reader = device(READER, "Reader", remote, opened.keys);
  await reader.sync();
  const found = await readdir(reader.root, {
    recursive: true,
    withFileTypes: true,
  });
  const paths = found
    .filter((item) => item.isFile())
    .map((item) =>
      relative(reader.root, join(item.parentPath, item.name))
        .split(sep)
        .join("/"),
    )
    .filter((path) => !path.startsWith("."))
    .sort();
  const files: Record<string, ExpectedFile> = {};
  const conflictCopies: Array<string> = [];
  for (const path of paths) {
    if (path.includes(CONFLICT_MARK)) {
      conflictCopies.push(path);
      continue;
    }
    const bytes = await readFile(join(reader.root, path));
    const sha256 = createHash("sha256").update(bytes).digest("hex");
    const json = path.endsWith(".json")
      ? parseJson(bytes.toString("utf8"))
      : null;
    files[path] = json === null ? { sha256 } : { sha256, json };
  }
  return {
    password,
    libraryId: opened.manifest.libraryId,
    devices: { [STUDIO]: "Studio", [LAPTOP]: "Laptop" },
    files,
    conflictCopies,
  };
}

function listObjects(folder: string, prefix = ""): Array<string> {
  return readdirSync(join(folder, prefix), { withFileTypes: true }).flatMap(
    (item) => {
      const key = prefix ? `${prefix}/${item.name}` : item.name;
      return item.isDirectory() ? listObjects(folder, key) : [key];
    },
  );
}

function writeFixture(remote: MemoryRemote, expected: Expected) {
  rmSync(ROOT, { recursive: true, force: true });
  for (const [key, body] of remote.objects) {
    const file = join(OBJECTS, key);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, body);
  }
  writeFileSync(EXPECTED, `${JSON.stringify(expected, null, 2)}\n`);
}

describe("bucket fixture", () => {
  it("reads back as expected.json", async () => {
    if (process.env.POND_SYNC_WRITE_VECTORS === "1") {
      const built = await build();
      writeFixture(built.remote, built.expected);
    }
    const expected: Expected = JSON.parse(readFileSync(EXPECTED, "utf8"));
    const remote = createMemoryRemote();
    for (const key of listObjects(OBJECTS)) {
      remote.objects.set(key, new Uint8Array(readFileSync(join(OBJECTS, key))));
    }
    const { recoveryCode: _code, ...rest } = expected;
    expect(await read(remote, expected.password)).toEqual(rest);
    expect(Object.keys(expected.files)).not.toContain("items/s2.info/note.md");
    expect(expected.files["items/s1.info/info.json"]?.json).toMatchObject({
      title: "Tidepool at Dusk",
      tags: ["sea", "blue"],
    });
    expect(expected.conflictCopies).toHaveLength(1);
  });

  it("opens with the recovery code", async () => {
    const expected: Expected = JSON.parse(readFileSync(EXPECTED, "utf8"));
    const remote = createMemoryRemote();
    for (const key of listObjects(OBJECTS)) {
      remote.objects.set(key, new Uint8Array(readFileSync(join(OBJECTS, key))));
    }
    const opened = await openRemoteLibrary(
      remote,
      expected.recoveryCode,
      "recovery",
    );
    expect(opened.manifest.libraryId).toBe(expected.libraryId);
  });
});

/** What the iOS app adds to `bucket-v1`, written by `WriterTests.writesThePhoneFixture` in `apps/ios/PondSync`. */
const PHONE = join(import.meta.dirname, "..", "test-vectors", "phone-v1");

describe("phone fixture", () => {
  it("syncs what the iOS app wrote into a computer's Library", async () => {
    const base: Expected = JSON.parse(readFileSync(EXPECTED, "utf8"));
    const phone: {
      device: string;
      deviceName: string;
      files: Record<string, string>;
    } = JSON.parse(readFileSync(join(PHONE, "expected.json"), "utf8"));
    const remote = createMemoryRemote();
    for (const folder of [OBJECTS, join(PHONE, "objects")]) {
      for (const key of listObjects(folder)) {
        remote.objects.set(
          key,
          new Uint8Array(readFileSync(join(folder, key))),
        );
      }
    }
    const found = await read(remote, base.password);
    for (const [path, sha256] of Object.entries(phone.files)) {
      expect(found.files[path]?.sha256, path).toBe(sha256);
    }
    expect(found.files["items/s1.info/info.json"]).toEqual(
      base.files["items/s1.info/info.json"],
    );
    expect(found.files["requests/phone1/request.json"]?.json).toMatchObject({
      kind: "files",
      files: ["IMG_0001.jpg", "note.txt"],
    });
  });
});
