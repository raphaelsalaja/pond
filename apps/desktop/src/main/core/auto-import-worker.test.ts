import { createHash } from "node:crypto";
import {
  copyFile,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  rename,
  rm,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createAutoImportWorker } from "./auto-import-worker";
import type { AutoImportWorkerOptions } from "./auto-import-worker";

function noop(): void {}

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture(mode: "copy" | "move" = "copy") {
  const root = await mkdtemp(join(tmpdir(), "pond-watch-test-"));
  roots.push(root);
  const directory = join(root, "watched");
  const library = join(root, "library");
  const trash = join(root, "trash");
  await mkdir(join(directory, "nested"), { recursive: true });
  await mkdir(library);
  await mkdir(trash);
  let time = 0;
  const imported = new Map<string, string>();
  const hashed: Array<string> = [];
  const options: AutoImportWorkerOptions = {
    directory,
    checkpointPath: join(library, "checkpoints.json"),
    seenPath: join(library, "seen.json"),
    mode,
    now: () => time,
    stableMs: 1000,
    async hashFile(path) {
      hashed.push(basename(path));
      return createHash("sha256")
        .update(await readFile(path))
        .digest("hex");
    },
    async ingest({ path, sourceId }) {
      const existing = imported.get(sourceId);
      if (existing) return { ok: true, id: existing };
      const id = `save-${imported.size}`;
      await copyFile(path, join(library, id));
      imported.set(sourceId, id);
      return { ok: true, id };
    },
    async trash(path) {
      await rename(path, join(trash, basename(path)));
    },
  };
  return {
    directory,
    library,
    trash,
    imported,
    hashed,
    options,
    advance: (ms: number) => {
      time += ms;
    },
  };
}

describe("auto-import reconciliation", () => {
  it("imports existing nested files only after they remain stable", async () => {
    const { directory, library, imported, options, advance } = await fixture();
    const path = join(directory, "nested", "image.png");
    await writeFile(path, "partial");
    const worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await writeFile(path, "complete original");
    await worker.scan();
    expect(imported.size).toBe(0);
    advance(1000);
    await worker.scan();
    expect(imported.size).toBe(1);
    expect(await readFile(join(library, "save-0"), "utf8")).toBe(
      "complete original",
    );
    await worker.stop();
  });

  it("uses durable checkpoints across restart and imports replacement content at the same path", async () => {
    const { directory, imported, options, advance } = await fixture();
    const path = join(directory, "image.png");
    await writeFile(path, "first");
    let worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await worker.scan();
    await worker.stop();
    worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(imported.size).toBe(1);
    await writeFile(path, "replacement image");
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(imported.size).toBe(2);
    await worker.stop();
  });

  it("retries a non-throwing failure and deletes source only after durable successful import", async () => {
    const { directory, imported, options, advance } = await fixture("move");
    const path = join(directory, "image.png");
    await writeFile(path, "original");
    const ingest = options.ingest;
    let attempts = 0;
    options.ingest = (input) =>
      ++attempts === 1 ? Promise.resolve({ ok: false }) : ingest(input);
    const worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(await readFile(path, "utf8")).toBe("original");
    advance(1000);
    await worker.scan();
    expect(imported.size).toBe(1);
    expect(await readdir(directory)).not.toContain("image.png");
    await worker.stop();
  });

  it("moves an imported source to the trash instead of deleting it", async () => {
    const { directory, trash, options, advance } = await fixture("move");
    await writeFile(join(directory, "image.png"), "original");
    const worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(await readdir(directory)).not.toContain("image.png");
    expect(await readFile(join(trash, "image.png"), "utf8")).toBe("original");
    await worker.stop();
  });

  it("drains in-flight import before stop resolves and accepts no later work", async () => {
    const { directory, imported, options, advance } = await fixture();
    await writeFile(join(directory, "image.png"), "original");
    let release: () => void = noop;
    const barrier = new Promise<void>((done) => {
      release = done;
    });
    let entered: () => void = noop;
    const started = new Promise<void>((done) => {
      entered = done;
    });
    const ingest = options.ingest;
    options.ingest = async (input) => {
      entered();
      await barrier;
      return ingest(input);
    };
    const worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    const scan = worker.scan();
    await started;
    let stopped = false;
    const stop = worker.stop().then(() => {
      stopped = true;
    });
    await Promise.resolve();
    expect(stopped).toBe(false);
    release();
    await scan;
    await stop;
    await writeFile(join(directory, "second.png"), "second");
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(imported.size).toBe(1);
  });

  it("does not delete a source replaced while its snapshot was imported", async () => {
    const { directory, library, options, advance } = await fixture("move");
    const path = join(directory, "image.png");
    await writeFile(path, "original");
    const ingest = options.ingest;
    options.ingest = async (input) => {
      await writeFile(path, "new replacement");
      return ingest(input);
    };
    const worker = await createAutoImportWorker(options);
    await worker.scan();
    advance(1000);
    await worker.scan();
    expect(await readFile(path, "utf8")).toBe("new replacement");
    expect(await readFile(join(library, "save-0"), "utf8")).toBe("original");
    await worker.stop();
  });

  it("refuses to start over a corrupt checkpoint file instead of overwriting it", async () => {
    const { options } = await fixture();
    await writeFile(options.checkpointPath, "{not json");
    await expect(createAutoImportWorker(options)).rejects.toThrow();
    expect(await readFile(options.checkpointPath, "utf8")).toBe("{not json");
  });
});

/** Starts a worker, lets every file settle, and returns the files it hashed. */
async function launch(
  { hashed, options, advance }: Awaited<ReturnType<typeof fixture>>,
  changes: Partial<AutoImportWorkerOptions> = {},
): Promise<Array<string>> {
  hashed.length = 0;
  const worker = await createAutoImportWorker({ ...options, ...changes });
  await worker.scan();
  advance(1000);
  await worker.scan();
  await worker.stop();
  return hashed.toSorted();
}

describe("files already imported", () => {
  it("reads no unchanged file again after a restart", async () => {
    const watch = await fixture();
    await writeFile(join(watch.directory, "a.png"), "a");
    await writeFile(join(watch.directory, "nested", "b.png"), "b");

    /** An import hashes the file and the copy it took of it. */
    expect(await launch(watch)).toEqual(["a.png", "a.png", "b.png", "b.png"]);
    expect(await launch(watch)).toEqual([]);
    expect(watch.imported.size).toBe(2);
  });

  it("imports a file again when its size or its modified time changed", async () => {
    const watch = await fixture();
    const longer = join(watch.directory, "longer.png");
    const newer = join(watch.directory, "newer.png");
    await writeFile(longer, "one");
    await writeFile(newer, "one");
    const time = new Date(1_700_000_000_000);
    const later = new Date(1_700_000_005_000);
    for (const path of [longer, newer]) await utimes(path, time, time);
    await launch(watch);

    await writeFile(longer, "three");
    await utimes(longer, time, time);
    await writeFile(newer, "two");
    await utimes(newer, later, later);

    expect(new Set(await launch(watch))).toEqual(
      new Set(["longer.png", "newer.png"]),
    );
    expect(watch.imported.size).toBe(4);
  });

  it("imports a replacement that kept the size and modified time", async () => {
    const watch = await fixture();
    const path = join(watch.directory, "a.png");
    const time = new Date(1_700_000_000_000);
    await writeFile(path, "one");
    await utimes(path, time, time);
    await launch(watch);

    const replacement = join(watch.library, "replacement.png");
    await writeFile(replacement, "two");
    await utimes(replacement, time, time);
    await rename(replacement, path);
    await launch(watch);

    expect(watch.imported.size).toBe(2);
  });

  it.each([
    ["missing", null],
    ["damaged", "{not json"],
    ["in another format", JSON.stringify({ version: 0, files: [] })],
  ])(
    "hashes again when the record is %s, then trusts the new one",
    async (_state, contents) => {
      const watch = await fixture();
      await writeFile(join(watch.directory, "a.png"), "a");
      await launch(watch);

      if (contents === null) await rm(watch.options.seenPath);
      else await writeFile(watch.options.seenPath, contents);

      expect(await launch(watch)).toEqual(["a.png"]);
      expect(await launch(watch)).toEqual([]);
      expect(watch.imported.size).toBe(1);
    },
  );

  it("hashes again when the checkpoint holds another hash", async () => {
    const watch = await fixture();
    const path = join(watch.directory, "a.png");
    await writeFile(path, "a");
    await launch(watch);

    /** What an older version leaves: it updates the checkpoint and not the record. */
    await writeFile(
      watch.options.checkpointPath,
      JSON.stringify({ [path]: "other" }),
    );

    expect(await launch(watch)).toContain("a.png");
  });

  it("keeps the checkpoints as plain hashes for older versions", async () => {
    const watch = await fixture();
    const path = join(watch.directory, "a.png");
    await writeFile(path, "a");
    await launch(watch);

    expect(
      JSON.parse(await readFile(watch.options.checkpointPath, "utf8")),
    ).toEqual({ [path]: expect.stringMatching(/^[0-9a-f]{64}$/) });
  });

  it("keeps what another folder's worker recorded", async () => {
    const watch = await fixture();
    const other = join(watch.library, "other");
    await mkdir(other);
    await writeFile(join(watch.directory, "a.png"), "a");
    await writeFile(join(other, "b.png"), "b");
    const first = await createAutoImportWorker(watch.options);
    const second = await createAutoImportWorker({
      ...watch.options,
      directory: other,
    });
    for (const worker of [first, second]) await worker.scan();
    watch.advance(1000);
    for (const worker of [first, second]) await worker.scan();
    for (const worker of [first, second]) await worker.stop();

    expect(await launch(watch)).toEqual([]);
    expect(await launch(watch, { directory: other })).toEqual([]);
  });

  it("does not record a file whose import failed", async () => {
    const watch = await fixture();
    await writeFile(join(watch.directory, "a.png"), "a");
    await launch(watch, { ingest: () => Promise.resolve({ ok: false }) });

    expect(await launch(watch)).toEqual(["a.png", "a.png"]);
    expect(watch.imported.size).toBe(1);
  });

  it("still hashes a recorded file before move mode sends it to the Trash", async () => {
    const watch = await fixture();
    await writeFile(join(watch.directory, "a.png"), "a");
    await launch(watch);

    expect(await launch(watch, { mode: "move" })).toEqual(["a.png"]);
    expect(await readdir(watch.trash)).toEqual(["a.png"]);
    expect(watch.imported.size).toBe(1);
  });
});

/** Asks for a scan every second, except while one runs, and returns the seconds that listed the folder. */
async function listings(
  { options, advance }: Awaited<ReturnType<typeof fixture>>,
  { seconds, listingMs }: { seconds: number; listingMs: number },
): Promise<Array<number>> {
  const listed: Array<number> = [];
  let second = 0;
  const worker = await createAutoImportWorker({
    ...options,
    async listFiles(directory) {
      listed.push(second);
      advance(listingMs);
      return [join(directory, "a.png")];
    },
  });
  while (second < seconds) {
    await worker.scan();
    const busyMs = listed.at(-1) === second ? listingMs : 0;
    const next = second + Math.floor(busyMs / 1000) + 1;
    advance((next - second) * 1000 - busyMs);
    second = next;
  }
  await worker.stop();
  return listed;
}

describe("time between scans", () => {
  it("lists a small folder every second", async () => {
    const watch = await fixture();
    expect(await listings(watch, { seconds: 5, listingMs: 40 })).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });

  it("waits twenty times as long as a slow listing took", async () => {
    const watch = await fixture();
    /** 200 ms of listing earns 4 seconds of rest, counted from when it finished. */
    expect(await listings(watch, { seconds: 11, listingMs: 200 })).toEqual([
      0, 5, 10,
    ]);
  });

  it("never waits more than 10 seconds", async () => {
    const watch = await fixture();
    /** Each listing ends 2 seconds in, and the next starts 9 seconds after that. */
    expect(await listings(watch, { seconds: 23, listingMs: 2000 })).toEqual([
      0, 11, 22,
    ]);
  });

  it("lists a slow folder every second until a new file is imported", async () => {
    const watch = await fixture();
    watch.options.stableMs = 1500;
    await writeFile(join(watch.directory, "a.png"), "a");
    /** Seen at 0, still settling at 1, imported at 2, then 4 seconds of rest. */
    expect(await listings(watch, { seconds: 8, listingMs: 200 })).toEqual([
      0, 1, 2, 7,
    ]);
    expect(watch.imported.size).toBe(1);
  });

  it("keeps listing every second when a file changes while it is copied", async () => {
    const watch = await fixture();
    const path = join(watch.directory, "a.png");
    await writeFile(path, "a");
    const { hashFile } = watch.options;
    let changed = false;
    watch.options.hashFile = async (file) => {
      const hash = (await hashFile?.(file)) ?? "";
      if (!changed) await writeFile(path, "changed");
      changed = true;
      return hash;
    };
    expect(await listings(watch, { seconds: 9, listingMs: 200 })).toEqual([
      0, 1, 2, 3, 8,
    ]);
    expect(watch.imported.size).toBe(1);
  });

  it("rests while a failed import waits to try again", async () => {
    const watch = await fixture();
    await writeFile(join(watch.directory, "a.png"), "a");
    watch.options.ingest = () => Promise.resolve({ ok: false });
    /** Seen at 0 and failed at 1, so it no longer keeps the folder at one second. */
    expect(await listings(watch, { seconds: 12, listingMs: 200 })).toEqual([
      0, 1, 6, 11,
    ]);
  });

  it("does not wait longer because a file took long to hash and import", async () => {
    const watch = await fixture();
    await writeFile(join(watch.directory, "a.png"), "a");
    const { hashFile, ingest } = watch.options;
    watch.options.hashFile = async (path) => {
      watch.advance(5000);
      return hashFile?.(path) ?? "";
    };
    watch.options.ingest = (input) => {
      watch.advance(5000);
      return ingest(input);
    };
    expect(await listings(watch, { seconds: 5, listingMs: 10 })).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(watch.imported.size).toBe(1);
  });

  it("scans at once when the system clock was set back", async () => {
    const watch = await fixture();
    let listed = 0;
    const worker = await createAutoImportWorker({
      ...watch.options,
      async listFiles() {
        listed += 1;
        watch.advance(1000);
        return [];
      },
    });
    await worker.scan();
    watch.advance(-3_600_000);
    await worker.scan();
    expect(listed).toBe(2);
    await worker.stop();
  });
});
