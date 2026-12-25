import { mkdtempSync, rmSync } from "node:fs";
import {
  chmod,
  mkdir,
  readdir,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { FileStat, LocalFiles } from "./files";
import {
  createNodeFiles,
  LibraryFolderMissingError,
  syncsByDefault,
} from "./files";

let root = "";
let locked: Array<string> = [];

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "pond-files-"));
});

afterEach(async () => {
  for (const folder of locked) await chmod(folder, 0o755);
  locked = [];
  rmSync(root, { recursive: true, force: true });
});

async function put(path: string, content = path) {
  /** Settled before the first wait, so a test that timed out can't write into the next test's folder. */
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content);
}

const savePaths = (count: number) =>
  Array.from({ length: count }, (_, index) => [
    `items/${index}.info/info.json`,
    `items/${index}.info/photo.jpg`,
  ]).flat();

async function putSaves(count: number) {
  await Promise.all(savePaths(count).map((path) => put(path)));
}

async function list(files: LocalFiles): Promise<Array<string>> {
  const paths: Array<string> = [];
  for await (const file of files.walk()) paths.push(file.path);
  return paths.sort();
}

/** Every file that isn't hidden, one folder at a time and depth first. */
async function oneByOne(folder = ""): Promise<Array<string>> {
  const paths: Array<string> = [];
  const items = await readdir(join(root, folder), { withFileTypes: true });
  for (const item of items) {
    if (item.name.startsWith(".")) continue;
    const path = folder ? `${folder}/${item.name}` : item.name;
    if (item.isDirectory()) paths.push(...(await oneByOne(path)));
    else if (item.isFile()) paths.push(path);
  }
  return paths;
}

/** Takes permissions away from a folder until the test ends. */
async function lock(path: string, mode: number) {
  const folder = join(root, path);
  locked.push(folder);
  await chmod(folder, mode);
}

/** Windows has no such permissions, and root ignores them. */
const permissionsApply = (process.getuid?.() ?? 0) !== 0;

/** Files that record every path the walk asks about, in order. */
function recorded() {
  const asked: Array<string> = [];
  const files = createNodeFiles(root, {
    include(path) {
      asked.push(path);
      return syncsByDefault(path);
    },
  });
  return { asked, files };
}

describe("walk", () => {
  it("lists every file that takes part, each once, with its size and time", async () => {
    await putSaves(20);
    await put("tags.json", "{}");
    await put("boards/a/b/c/deep.json");
    await put(".pond/staging/half.bin");
    await put("items/0.info/.DS_Store");
    await put("cache/preview.bin");
    await mkdir(join(root, "items/empty.info"));
    const asked: Array<string> = [];
    const files = createNodeFiles(root, {
      include(path) {
        asked.push(path);
        return syncsByDefault(path) && path !== "cache/";
      },
    });

    const found: Array<{ path: string } & FileStat> = [];
    for await (const file of files.walk()) found.push(file);
    expect(found.map((file) => file.path).sort()).toEqual(
      ["boards/a/b/c/deep.json", "tags.json", ...savePaths(20)].sort(),
    );
    for (const file of found) {
      const { size, mtimeMs } = await stat(join(root, file.path));
      expect(file).toEqual({ path: file.path, size, mtimeMs });
    }

    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).toContain("items/empty.info/");
    expect(asked).toContain(".pond/");
    expect(asked).toContain("items/0.info/.DS_Store");
    expect(asked).not.toContain("cache/preview.bin");
    expect(asked).not.toContain(".pond/staging/");
  });

  it("keeps the order of reading one folder at a time", async () => {
    await putSaves(40);
    await put("tags.json");
    await put(".pond/state.json");
    await mkdir(join(root, "boards/empty"), { recursive: true });
    const folders = ["boards/a", "boards/a/b", "boards/a/b/c", "notes"];
    const written = folders.flatMap((folder) =>
      Array.from({ length: 20 }, (_, index) => [
        `${folder}/${index}.md`,
        ...(index % 4 === 0 ? [`${folder}/${index}.info/info.json`] : []),
      ]).flat(),
    );
    await Promise.all(written.map((path) => put(path)));
    const paths: Array<string> = [];
    for await (const file of createNodeFiles(root).walk())
      paths.push(file.path);
    expect(paths).toHaveLength(181);
    expect(paths).toEqual(await oneByOne());
  });

  it("never follows a symlink", async () => {
    await put("items/a.info/info.json");
    await put(".outside/secret.md");
    await symlink(join(root, ".outside"), join(root, "items/linked"));
    await symlink(
      join(root, ".outside/secret.md"),
      join(root, "items/a.info/linked.md"),
    );
    await symlink(root, join(root, "items/loop"));
    expect(await list(createNodeFiles(root))).toEqual([
      "items/a.info/info.json",
    ]);
  });

  it("lists only files it can open again when names aren't NFC", async () => {
    await put("items/Cafe\u0301.info/A\u030A.txt");
    await put("items/Caf\u00E9 2.info/\u00C5.txt");
    const files = createNodeFiles(root);

    /** APFS opens a file by either form. Other disks don't, and there sync leaves the file out. */
    const eitherForm = await files.stat("items/Caf\u00E9.info/\u00C5.txt");
    const found = await list(files);
    expect(found).toEqual([
      "items/Caf\u00E9 2.info/\u00C5.txt",
      ...(eitherForm ? ["items/Caf\u00E9.info/\u00C5.txt"] : []),
    ]);
    for (const path of found) {
      const info = await files.stat(path);
      expect(await files.read(path, 0, 100)).toHaveLength(info?.size ?? -1);
    }
  });

  it("throws when the Library folder is missing", async () => {
    await expect(list(createNodeFiles(join(root, "gone")))).rejects.toThrow(
      LibraryFolderMissingError,
    );
  });

  it.skipIf(!permissionsApply)(
    "throws when the Library folder can't be read",
    async () => {
      await put("tags.json");
      await lock("", 0o000);
      await expect(list(createNodeFiles(root))).rejects.toThrow(
        LibraryFolderMissingError,
      );
    },
  );

  /** Vitest also fails these when a second folder's error goes unhandled. */
  it.skipIf(!permissionsApply).each([
    ["folders can't be read", 0o000],
    ["files can't be checked", 0o444],
  ])("throws and stops when some %s", async (_, mode) => {
    await putSaves(20);
    for (const index of [6, 7, 8]) await lock(`items/${index}.info`, mode);
    const { asked, files } = recorded();
    await expect(list(files)).rejects.toMatchObject({ code: "EACCES" });
    const before = asked.length;
    await expect(list(createNodeFiles(root))).rejects.toThrow();
    expect(asked).toHaveLength(before);
  });

  it("skips a folder or file that vanishes midway, and nothing else", async () => {
    await putSaves(20);
    const files = createNodeFiles(root, {
      include(path) {
        if (path === "items/7.info/" || path === "items/3.info/photo.jpg")
          rmSync(join(root, path), { recursive: true });
        return syncsByDefault(path);
      },
    });
    expect(await list(files)).toEqual(
      savePaths(20)
        .filter(
          (path) =>
            !path.startsWith("items/7.info/") &&
            path !== "items/3.info/photo.jpg",
        )
        .sort(),
    );
  });

  it("reads several folders at once, up to a limit, and stops when the caller does", async () => {
    await putSaves(40);
    const { asked, files } = recorded();
    for await (const file of files.walk()) {
      expect(file.path).toMatch(/^items\//);
      break;
    }
    const opened = new Set(
      asked.flatMap((path) => (path.endsWith("/") ? [] : [dirname(path)])),
    );
    expect(opened.size).toBeGreaterThan(1);
    expect(opened.size).toBeLessThanOrEqual(16);

    const before = asked.length;
    expect(await list(createNodeFiles(root))).toHaveLength(80);
    expect(asked).toHaveLength(before);
  });
});
