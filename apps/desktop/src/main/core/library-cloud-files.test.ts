import { join, sep } from "node:path";
import { expect, it } from "vitest";
import {
  downloadLibraryIndexFiles,
  isCloudPlaceholder,
} from "./library-cloud-files";
import type {
  CloudDownloadProgress,
  LibraryFileAccess,
} from "./library-cloud-files";

const ROOT = "/cloud/Personal.pond";

interface FakeFile {
  size: number;
  local: boolean;
  /** iCloud can't reach the file: reading it rejects. */
  unreachable?: boolean;
  /** iCloud never answers: reading it waits forever. */
  stalled?: boolean;
}

/** Models iCloud Drive: a placeholder has its size but no blocks until a read downloads it. */
function fakeCloudDrive(entries: Record<string, FakeFile>) {
  const files = new Map(
    Object.entries(entries).map(([path, file]) => [join(ROOT, path), file]),
  );
  const reads: Array<string> = [];
  const stall = Promise.withResolvers<void>();
  const access: LibraryFileAccess = {
    async listDirectory(path) {
      /* Paths arrive in the platform's own form, as `join` builds them: backslashes on Windows. */
      const dir = join(path);
      const children = new Map<string, boolean>();
      for (const file of files.keys()) {
        if (!file.startsWith(`${dir}${sep}`)) continue;
        const [name, ...rest] = file.slice(dir.length + 1).split(sep);
        if (name) children.set(name, rest.length === 0);
      }
      if (children.size === 0) throw new Error(`ENOENT: ${path}`);
      return [...children].map(([name, isFile]) => ({
        name,
        isFile,
        isDirectory: !isFile,
      }));
    },
    async size(path) {
      const file = files.get(join(path));
      if (!file) throw new Error(`ENOENT: ${path}`);
      return { size: file.size, blocks: file.local ? 8 : 0 };
    },
    async read(path) {
      const file = files.get(join(path));
      if (!file) throw new Error(`ENOENT: ${path}`);
      reads.push(path);
      if (file.stalled) {
        stall.resolve();
        return new Promise<void>(() => {});
      }
      if (file.unreachable) throw new Error("EIO");
      file.local = true;
    },
  };
  return { access, files, reads, stalling: stall.promise };
}

function saveRecords(count: number, local: boolean) {
  const entries: Record<string, FakeFile> = {};
  for (let index = 0; index < count; index += 1) {
    entries[`items/save-${index}.info/info.json`] = { size: 400, local };
    entries[`items/save-${index}.info/source.json`] = { size: 900, local };
    entries[`items/save-${index}.info/photo.jpg`] = { size: 90_000, local };
  }
  return entries;
}

it("treats a sized file with no blocks as a placeholder only on macOS", () => {
  expect(isCloudPlaceholder({ size: 400, blocks: 0 }, "darwin")).toBe(true);
  expect(isCloudPlaceholder({ size: 400, blocks: 8 }, "darwin")).toBe(false);
  expect(isCloudPlaceholder({ size: 0, blocks: 0 }, "darwin")).toBe(false);
  expect(isCloudPlaceholder({ size: 400, blocks: 0 }, "win32")).toBe(false);
});

it("downloads Library files and Save records but leaves originals in iCloud", async () => {
  const drive = fakeCloudDrive({
    "metadata.json": { size: 120, local: false },
    "settings.json": { size: 300, local: true },
    ...saveRecords(3, false),
  });
  const progress: Array<CloudDownloadProgress> = [];

  const result = await downloadLibraryIndexFiles({
    root: ROOT,
    platform: "darwin",
    signal: new AbortController().signal,
    onProgress: (update) => progress.push(update),
    files: drive.access,
  });

  expect(result).toEqual({ status: "downloaded", total: 7 });
  expect(progress[0]).toEqual({ downloaded: 0, total: 7 });
  expect(progress.at(-1)).toEqual({ downloaded: 7, total: 7 });
  expect(drive.reads).not.toContain(join(ROOT, "settings.json"));
  expect(drive.reads.some((path) => path.endsWith("photo.jpg"))).toBe(false);
  expect(drive.files.get(join(ROOT, "metadata.json"))?.local).toBe(true);
});

it("reports a downloaded Library as local without reading anything", async () => {
  const drive = fakeCloudDrive({
    "metadata.json": { size: 120, local: true },
    ...saveRecords(2, true),
  });
  const progress: Array<CloudDownloadProgress> = [];

  const result = await downloadLibraryIndexFiles({
    root: ROOT,
    platform: "darwin",
    signal: new AbortController().signal,
    onProgress: (update) => progress.push(update),
    files: drive.access,
  });

  expect(result).toEqual({ status: "local" });
  expect(progress).toEqual([]);
  expect(drive.reads).toEqual([]);
});

it("skips the check off macOS", async () => {
  const drive = fakeCloudDrive(saveRecords(2, false));

  const result = await downloadLibraryIndexFiles({
    root: ROOT,
    platform: "linux",
    signal: new AbortController().signal,
    onProgress: () => {},
    files: drive.access,
  });

  expect(result).toEqual({ status: "local" });
  expect(drive.reads).toEqual([]);
});

it("keeps going when iCloud can't download one file", async () => {
  const drive = fakeCloudDrive({
    "metadata.json": { size: 120, local: false, unreachable: true },
    ...saveRecords(1, false),
  });

  const result = await downloadLibraryIndexFiles({
    root: ROOT,
    platform: "darwin",
    signal: new AbortController().signal,
    onProgress: () => {},
    files: drive.access,
  });

  expect(result).toEqual({ status: "downloaded", total: 3 });
  expect(
    drive.files.get(join(ROOT, "items/save-0.info/info.json"))?.local,
  ).toBe(true);
});

it("returns as soon as the switch is cancelled while iCloud stalls", async () => {
  const drive = fakeCloudDrive({
    "metadata.json": { size: 120, local: false, stalled: true },
    ...saveRecords(1, false),
  });
  const controller = new AbortController();

  const pending = downloadLibraryIndexFiles({
    root: ROOT,
    platform: "darwin",
    signal: controller.signal,
    onProgress: () => {},
    files: drive.access,
  });
  await drive.stalling;
  controller.abort();

  await expect(pending).resolves.toEqual({ status: "cancelled" });
});
