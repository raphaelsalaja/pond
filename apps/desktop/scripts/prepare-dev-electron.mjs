#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { constants, readFileSync } from "node:fs";
import {
  copyFile,
  cp,
  lstat,
  mkdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";

const APP_NAME = "Pond";
const FORMAT_VERSION = 1;
const appRoot = resolve(import.meta.dirname, "..");

function patch(plist, key, value) {
  const re = new RegExp(`(<key>${key}</key>\\s*<string>)[^<]*(</string>)`, "g");
  return plist.replaceAll(re, `$1${value}$2`);
}

export function devElectronCacheRoot({
  env = process.env,
  home = homedir(),
} = {}) {
  return (
    env.POND_DEV_ELECTRON_CACHE_DIR ??
    join(home, "Library", "Caches", "Pond", "dev-electron")
  );
}

function electronPackage(root) {
  const require = createRequire(resolve(root, "package.json"));
  const packagePath = require.resolve("electron/package.json");
  const packageJson = JSON.parse(readFileSync(packagePath, "utf8"));
  return { path: dirname(packagePath), version: packageJson.version };
}

function iconHash(root) {
  try {
    return createHash("sha256")
      .update(readFileSync(resolve(root, "build/icon.icns")))
      .digest("hex")
      .slice(0, 12);
  } catch (error) {
    if (error.code === "ENOENT") return "no-icon";
    throw error;
  }
}

export function devElectronDist({
  root = appRoot,
  platform = process.platform,
  env = process.env,
  home = homedir(),
  cacheRoot,
} = {}) {
  if (platform !== "darwin") return null;
  const electron = electronPackage(root);
  const name =
    `electron-${electron.version}-${iconHash(root)}-v${FORMAT_VERSION}`.replaceAll(
      /[^a-zA-Z0-9.-]/g,
      "-",
    );
  return join(cacheRoot ?? devElectronCacheRoot({ env, home }), name, "dist");
}

async function validRuntime(dist) {
  const runtimeRoot = dirname(dist);
  try {
    const marker = JSON.parse(
      await readFile(join(runtimeRoot, "pond-dev-electron.json"), "utf8"),
    );
    if (marker.format !== FORMAT_VERSION) return false;
    const link = await lstat(join(dist, "Electron.app"));
    const executable = await lstat(
      join(dist, "Pond.app/Contents/MacOS/Electron"),
    );
    return link.isSymbolicLink() && executable.isFile();
  } catch {
    return false;
  }
}

async function copyPondIcon(root, resourcesDir) {
  try {
    await copyFile(
      resolve(root, "build/icon.icns"),
      resolve(resourcesDir, "electron.icns"),
    );
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function prepareDevElectron({
  root = appRoot,
  platform = process.platform,
  env = process.env,
  home = homedir(),
  cacheRoot,
  log = console.log,
} = {}) {
  const dist = devElectronDist({ root, platform, env, home, cacheRoot });
  if (!dist) return null;
  if (await validRuntime(dist)) {
    log(`[pond] development Electron runtime ready (${dist})`);
    return dist;
  }

  const electron = electronPackage(root);
  const sourceDist = resolve(electron.path, "dist");
  const sourceApp = resolve(sourceDist, "Electron.app");
  const runtimeRoot = dirname(dist);
  const effectiveCacheRoot = dirname(runtimeRoot);
  const stagingRoot = join(
    effectiveCacheRoot,
    `.${basename(runtimeRoot)}-${process.pid}-${randomUUID()}`,
  );
  const stagingDist = join(stagingRoot, "dist");
  const pondApp = join(stagingDist, `${APP_NAME}.app`);
  const contents = join(pondApp, "Contents");
  const resourcesDir = join(contents, "Resources");

  let patchedIcon = false;
  await mkdir(effectiveCacheRoot, { recursive: true });
  try {
    await rm(stagingRoot, { recursive: true, force: true });
    await mkdir(stagingDist, { recursive: true });
    await cp(sourceApp, pondApp, {
      mode: constants.COPYFILE_FICLONE,
      recursive: true,
      verbatimSymlinks: true,
    });

    const plistPath = join(contents, "Info.plist");
    const plist = await readFile(plistPath, "utf8");
    await writeFile(
      plistPath,
      patch(
        patch(plist, "CFBundleName", APP_NAME),
        "CFBundleDisplayName",
        APP_NAME,
      ),
    );
    patchedIcon = await copyPondIcon(root, resourcesDir);

    for (const file of ["LICENSE", "LICENSES.chromium.html", "version"]) {
      await copyFile(
        join(sourceDist, file),
        join(stagingDist, file),
        constants.COPYFILE_FICLONE,
      );
    }
    await symlink(`${APP_NAME}.app`, join(stagingDist, "Electron.app"), "dir");
    await writeFile(
      join(stagingRoot, "pond-dev-electron.json"),
      `${JSON.stringify({ format: FORMAT_VERSION, electron: electron.version }, null, 2)}\n`,
    );

    if (!(await validRuntime(dist))) {
      await rm(runtimeRoot, { recursive: true, force: true });
    }
    try {
      await rename(stagingRoot, runtimeRoot);
    } catch (error) {
      if (!(await validRuntime(dist))) throw error;
    }
  } finally {
    await rm(stagingRoot, { recursive: true, force: true });
  }

  spawnSync(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
    ["-f", join(dist, `${APP_NAME}.app`)],
    { stdio: "ignore" },
  );

  log(
    `[pond] development Electron runtime ready (${dist})${patchedIcon ? "" : "; Pond icon unavailable"}`,
  );
  return dist;
}

async function main() {
  await prepareDevElectron();
}

function fail(error) {
  console.error(
    "[pond] development Electron runtime preparation failed:",
    error,
  );
  process.exitCode = 1;
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (import.meta.filename === invokedPath) {
  main().catch(fail);
}
