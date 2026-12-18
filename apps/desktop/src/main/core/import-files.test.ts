import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { importFiles } from "./import-files";

const roots: Array<string> = [];
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), "pond-folder-import-"));
  roots.push(root);
  const tree = join(root, "Design");
  await mkdir(join(tree, "Type"), { recursive: true });
  await writeFile(join(tree, "reference.png"), "reference");
  await writeFile(join(tree, "Type", "reference.png"), "type");
  const folders: Array<{ id: string; name: string; parentId: string | null }> =
    [];
  const files: Array<{
    id: string;
    filePaths: Array<string>;
    tags: Array<string>;
    importedFrom?: string;
    folderIds: Array<string>;
  }> = [];
  const restored: Array<{ id: string; folderIds: Array<string> | null }> = [];
  const runtime: NonNullable<Parameters<typeof importFiles>[1]> = {
    async createFolder(input) {
      const folder = { ...input, id: `folder-${folders.length}` };
      folders.push(folder);
      return folder;
    },
    async importFile(input) {
      const file = { ...input, id: `save-${files.length}`, folderIds: [] };
      files.push(file);
      return { ok: true, id: file.id };
    },
    async folderIdsForSave(id) {
      return files.find((value) => value.id === id)?.folderIds ?? [];
    },
    async assignFolders(id, folderIds) {
      const file = files.find((value) => value.id === id);
      if (!file) return { ok: false };
      file.folderIds = folderIds;
      return { ok: true };
    },
    async restoreIntoFolders(id, folderIds) {
      restored.push({ id, folderIds });
      return { ok: true };
    },
  };
  return { tree, root, folders, files, restored, runtime };
}

describe("restoring a trashed duplicate", () => {
  it("restores and files the existing Save in one step instead of importing", async () => {
    const { tree, files, restored, runtime } = await fixture();
    const path = join(tree, "reference.png");
    const result = await importFiles(
      {
        paths: [path],
        folderIds: ["destination"],
        useExisting: { [path]: "trashed-save" },
        restore: new Set([path]),
      },
      runtime,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.ids).toEqual(["trashed-save"]);
    expect(files).toEqual([]);
    expect(restored).toEqual([
      { id: "trashed-save", folderIds: ["destination"] },
    ]);
  });
});

describe("hierarchy-preserving file import", () => {
  it("creates matching nested folders and keeps same-name files in their own folders", async () => {
    const { tree, folders, files, runtime } = await fixture();
    const result = await importFiles(
      { paths: [tree], tags: ["inspiration"], folderIds: ["destination"] },
      runtime,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.ids).toHaveLength(2);
    expect(folders).toEqual([
      { id: "folder-0", name: "Design", parentId: "destination" },
      { id: "folder-1", name: "Type", parentId: "folder-0" },
    ]);
    expect(
      files.find(
        (file) => file.filePaths[0] === join(tree, "Type", "reference.png"),
      )?.folderIds,
    ).toEqual(["destination", "folder-1"]);
    expect(
      files.find((file) => file.filePaths[0] === join(tree, "reference.png"))
        ?.folderIds,
    ).toEqual(["destination", "folder-0"]);
    expect(files.every((file) => file.tags.includes("inspiration"))).toBe(true);
    expect(files.every((file) => file.importedFrom === "files")).toBe(true);
  });

  it("records the origin the caller names", async () => {
    const { tree, files, runtime } = await fixture();
    await importFiles(
      { paths: [join(tree, "reference.png")], origin: "clipboard" },
      runtime,
    );
    expect(files.map((file) => file.importedFrom)).toEqual(["clipboard"]);
  });

  it("imports standalone files without manufacturing a parent folder", async () => {
    const { tree, folders, files, runtime } = await fixture();
    const path = join(tree, "reference.png");
    const result = await importFiles({ paths: [path, path] }, runtime);
    if (!result.ok) throw new Error(result.error);
    expect(result.ids).toHaveLength(1);
    expect(folders).toEqual([]);
    expect(files[0]?.folderIds).toEqual([]);
  });

  it("reuses reviewed duplicates without creating another Save", async () => {
    const { tree, files, runtime } = await fixture();
    const path = join(tree, "reference.png");
    files.push({
      id: "existing-save",
      filePaths: [],
      tags: [],
      folderIds: [],
    });
    const result = await importFiles(
      {
        paths: [path],
        folderIds: ["destination"],
        useExisting: { [path]: "existing-save" },
      },
      runtime,
    );
    expect(result).toMatchObject({ ok: true, ids: ["existing-save"] });
    expect(files).toHaveLength(1);
    expect(files[0]?.folderIds).toEqual(["destination"]);
  });

  it("adds the destination to a reviewed duplicate without removing its folders", async () => {
    const { tree, files, runtime } = await fixture();
    const path = join(tree, "reference.png");
    files.push({
      id: "existing-save",
      filePaths: [],
      tags: [],
      folderIds: ["elsewhere"],
    });
    await importFiles(
      {
        paths: [path],
        folderIds: ["destination"],
        useExisting: { [path]: "existing-save" },
      },
      runtime,
    );
    expect(files[0]?.folderIds).toEqual(["elsewhere", "destination"]);
  });

  it("imports a few files at once and still answers in the order given", async () => {
    const { root, runtime } = await fixture();
    const names = ["0", "1", "2", "3", "4", "5"];
    const paths = names.map((name) => join(root, `${name}.png`));
    await Promise.all(paths.map((path) => writeFile(path, "picture")));
    let running = 0;
    let most = 0;
    /** Holds the first imports until four overlap, so a slow disk can't let one finish before the fourth starts. */
    const fourRunning = Promise.withResolvers<void>();
    const result = await importFiles(
      { paths },
      {
        ...runtime,
        async importFile({ filePaths }) {
          const at = paths.indexOf(filePaths[0] ?? "");
          running += 1;
          most = Math.max(most, running);
          if (running === 4) fourRunning.resolve();
          await fourRunning.promise;
          await new Promise((done) => {
            setTimeout(done, (paths.length - at) * 5);
          });
          running -= 1;
          return at === 2
            ? { ok: false, error: "unreadable" }
            : { ok: true, id: `save-${at}` };
        },
      },
    );
    expect(most).toBe(4);
    expect(result).toEqual({
      ok: true,
      ids: ["save-0", "save-1", "save-3", "save-4", "save-5"],
      failedPaths: [paths[2]],
    });
  });

  it("continues readable files and reports failed paths without false success counts", async () => {
    const { tree, root, runtime } = await fixture();
    const missing = join(root, "missing.png");
    const result = await importFiles(
      { paths: [missing, join(tree, "reference.png")] },
      runtime,
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.ids).toHaveLength(1);
    expect(result.failedPaths).toEqual([missing]);
  });
});
