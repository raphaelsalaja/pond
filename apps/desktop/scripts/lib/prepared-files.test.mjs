import assert from "node:assert/strict";
import {
  mkdtemp,
  readdir,
  readFile,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { prepare, preparedFilesRoot, preparedKey } from "./prepared-files.mjs";

async function folder(t) {
  const dir = await mkdtemp(join(tmpdir(), "pond-prepared-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

void test("makes a file once and copies it for the next checkout", async (t) => {
  const dir = await folder(t);
  const root = join(dir, "shared");
  let runs = 0;
  const make = async (path) => {
    runs++;
    await writeFile(path, "icon");
  };
  const first = join(dir, "a/build/icon.png");
  const second = join(dir, "b/build/icon.png");

  assert.equal(await prepare({ key: "k", out: first, make, root }), true);
  const started = Date.now();
  assert.equal(await prepare({ key: "k", out: second, make, root }), false);

  assert.equal(runs, 1);
  assert.equal(await readFile(second, "utf8"), "icon");
  assert.ok((await stat(second)).mtimeMs >= started - 1000);
});

async function stopHalfway(path) {
  await writeFile(path, "half");
  throw new Error("stopped");
}

void test("shares nothing when making a file fails", async (t) => {
  const dir = await folder(t);
  const root = join(dir, "shared");
  await assert.rejects(
    prepare({ key: "k", out: join(dir, "out"), make: stopHalfway, root }),
    /stopped/,
  );
  assert.deepEqual(await readdir(root), []);
});

void test("changes the key with the source bytes and the values", async (t) => {
  const dir = await folder(t);
  const file = join(dir, "source.png");
  await writeFile(file, "a");
  const key = (...values) => preparedKey({ files: [file], values });
  const first = await key("dock", "1");
  assert.equal(await key("dock", "1"), first);
  assert.notEqual(await key("dock", "2"), first);
  assert.notEqual(await key("dock1", ""), await key("dock", "1"));
  await writeFile(file, "b");
  assert.notEqual(await key("dock", "1"), first);
});

function rootOn(platform, env = {}) {
  return preparedFilesRoot({ env, home: "/home/me", platform });
}

void test("keeps shared files in the user's cache folder", () => {
  assert.equal(
    rootOn("darwin"),
    join("/home/me", "Library/Caches", "Pond", "prepared"),
  );
  assert.equal(rootOn("linux"), join("/home/me", ".cache", "Pond", "prepared"));
  assert.equal(
    rootOn("linux", { POND_PREPARED_FILES_DIR: "/tmp/p" }),
    "/tmp/p",
  );
});
