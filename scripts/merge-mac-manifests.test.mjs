import assert from "node:assert/strict";
import test from "node:test";
import { mergeMacManifests } from "./merge-mac-manifests.mjs";

const HASH = {
  "x64.zip": "l3y1F+r89gAw==",
  "arm64.zip": "8C/xoMrGn6HK==",
  "x64.dmg": "9Rm9zZt0UsoK==",
  "arm64.dmg": "MvmjzkkqIZcB==",
};

const entry = (file) =>
  `  - url: Pond-2.12.8-${file}\n    sha512: ${HASH[file]}\n    size: 224321047\n`;

const manifest = (list, main = list[0], version = "2.12.8") =>
  `version: ${version}\nfiles:\n${list.map(entry).join("")}path: Pond-2.12.8-${main}\nsha512: ${HASH[main]}\nreleaseDate: '2026-12-24T19:35:03.197Z'\n`;

const x64 = manifest(["x64.zip", "x64.dmg"]);
const arm64 = manifest(["arm64.zip", "arm64.dmg"]);

void test("matches the manifest one build of both architectures writes", () => {
  assert.equal(
    mergeMacManifests({ arm64, x64 }),
    manifest(["x64.zip", "arm64.zip", "x64.dmg", "arm64.dmg"]),
  );
});

void test("rejects builds of different versions", () => {
  assert.throws(
    () =>
      mergeMacManifests({
        arm64: manifest(["arm64.zip", "arm64.dmg"], "arm64.zip", "2.12.7"),
        x64,
      }),
    /different versions/,
  );
});

void test("rejects a build with a missing or swapped file", () => {
  assert.throws(
    () => mergeMacManifests({ arm64: manifest(["arm64.zip"]), x64 }),
    /no Pond-2\.12\.8-arm64\.dmg/,
  );
  assert.throws(
    () => mergeMacManifests({ arm64: x64, x64: arm64 }),
    /no Pond-2\.12\.8-x64\.zip/,
  );
});

void test("rejects a file entry it can't read", () => {
  assert.throws(
    () =>
      mergeMacManifests({
        arm64: arm64.replace("    size: 224321047\n", ""),
        x64,
      }),
    /unknown format/,
  );
});
