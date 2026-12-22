import assert from "node:assert/strict";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, it } from "node:test";
import {
  devElectronDist,
  prepareDevElectron,
} from "./prepare-dev-electron.mjs";

const roots = [];

afterEach(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
  roots.length = 0;
});

function tempDir(name) {
  const root = mkdtempSync(join(tmpdir(), name));
  roots.push(root);
  return root;
}

function electronFixture() {
  const root = tempDir("pond-dev-electron-");
  const electronPkg = join(root, "node_modules/electron");
  const contents = join(electronPkg, "dist/Electron.app/Contents");
  const framework = join(contents, "Frameworks/Electron Framework.framework");
  mkdirSync(join(contents, "MacOS"), { recursive: true });
  mkdirSync(join(framework, "Versions/A"), { recursive: true });
  mkdirSync(join(contents, "Resources/en.lproj"), { recursive: true });
  symlinkSync("A", join(framework, "Versions/Current"), "dir");
  symlinkSync(
    "Versions/Current/Electron Framework",
    join(framework, "Electron Framework"),
  );
  writeFileSync(join(root, "package.json"), "{}");
  writeFileSync(
    join(electronPkg, "package.json"),
    '{"name":"electron","version":"44.4.0"}',
  );
  writeFileSync(join(contents, "MacOS/Electron"), "electron-binary");
  chmodSync(join(contents, "MacOS/Electron"), 0o755);
  writeFileSync(join(contents, "PkgInfo"), "APPL????");
  writeFileSync(
    join(contents, "Info.plist"),
    [
      "<plist>",
      "<dict>",
      "<key>CFBundleName</key>",
      "<string>Electron</string>",
      "<key>CFBundleDisplayName</key>",
      "<string>Electron</string>",
      "</dict>",
      "</plist>",
    ].join("\n"),
  );
  writeFileSync(join(contents, "Resources/electron.icns"), "electron-icon");
  writeFileSync(join(contents, "Resources/default_app.asar"), "asar");
  writeFileSync(join(framework, "Versions/A/Electron Framework"), "framework");
  writeFileSync(join(electronPkg, "dist/version"), "v44.4.0");
  writeFileSync(join(electronPkg, "dist/LICENSE"), "license");
  writeFileSync(join(electronPkg, "dist/LICENSES.chromium.html"), "licenses");
  mkdirSync(join(root, "build"), { recursive: true });
  writeFileSync(join(root, "build/icon.icns"), "pond-icon");
  return { root, contents };
}

void describe("prepareDevElectron", () => {
  void it("builds a cached branded runtime without mutating the installed Electron app", async () => {
    const { root, contents } = electronFixture();
    const cacheRoot = tempDir("pond-dev-electron-cache-");
    const sourcePlist = readFileSync(join(contents, "Info.plist"), "utf8");

    const dist = await prepareDevElectron({
      root,
      platform: "darwin",
      cacheRoot,
      log: () => {},
    });

    assert.equal(
      dist,
      devElectronDist({ root, platform: "darwin", cacheRoot }),
    );
    assert.equal(
      readFileSync(join(contents, "Info.plist"), "utf8"),
      sourcePlist,
    );
    assert.equal(readlinkSync(join(dist, "Electron.app")), "Pond.app");
    assert.equal(
      lstatSync(join(dist, "Pond.app/Contents/Frameworks")).isSymbolicLink(),
      false,
    );
    assert.equal(
      lstatSync(
        join(
          dist,
          "Pond.app/Contents/Frameworks/Electron Framework.framework/Electron Framework",
        ),
      ).isSymbolicLink(),
      true,
    );
    assert.equal(
      readFileSync(join(dist, "Pond.app/Contents/MacOS/Electron"), "utf8"),
      "electron-binary",
    );
    assert.equal(
      readFileSync(
        join(dist, "Pond.app/Contents/Resources/electron.icns"),
        "utf8",
      ),
      "pond-icon",
    );
    assert.equal(
      readFileSync(
        join(dist, "Pond.app/Contents/Resources/default_app.asar"),
        "utf8",
      ),
      "asar",
    );
    assert.equal(readFileSync(join(dist, "version"), "utf8"), "v44.4.0");

    const plist = readFileSync(
      join(dist, "Pond.app/Contents/Info.plist"),
      "utf8",
    );
    assert.match(plist, /<key>CFBundleName<\/key>\s*<string>Pond<\/string>/);
    assert.match(
      plist,
      /<key>CFBundleDisplayName<\/key>\s*<string>Pond<\/string>/,
    );
    if (process.platform !== "win32") {
      assert.ok(
        lstatSync(join(dist, "Pond.app/Contents/MacOS/Electron")).mode & 0o111,
      );
    }
  });

  void it("keys the cache by the Electron version and Pond icon", async () => {
    const { root } = electronFixture();
    const cacheRoot = tempDir("pond-dev-electron-cache-");
    const first = devElectronDist({ root, platform: "darwin", cacheRoot });
    writeFileSync(join(root, "build/icon.icns"), "changed-icon");
    const second = devElectronDist({ root, platform: "darwin", cacheRoot });
    assert.notEqual(first, second);
    assert.match(first, /electron-44\.4\.0-/);
  });

  void it("does nothing outside macOS", async () => {
    const { root } = electronFixture();
    assert.equal(
      await prepareDevElectron({ root, platform: "linux", log: () => {} }),
      null,
    );
  });
});
