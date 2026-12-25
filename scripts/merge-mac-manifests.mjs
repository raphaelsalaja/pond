// Joins the `latest-mac.yml` files of the two single-architecture macOS builds
// into the one electron-updater reads. The result matches what one build of
// both architectures writes: ZIPs before DMGs, x64 before arm64, and the x64
// ZIP as the top-level file for clients that predate the `files` list.
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

function field(manifest, name) {
  const value = manifest.match(new RegExp(`^${name}: (.+)$`, "m"))?.[1];
  if (!value) throw new Error(`The manifest has no ${name}`);
  return value;
}

function files(manifest) {
  const entries = [
    ...manifest.matchAll(
      /^ {2}- url: (\S+)\n {4}sha512: (\S+)\n {4}size: (\d+)$/gm,
    ),
  ].map(([text, url]) => ({ text, url }));
  const listed = manifest.match(/^ {2}- /gm)?.length ?? 0;
  if (entries.length === 0 || entries.length !== listed) {
    throw new Error("The manifest lists a file in an unknown format");
  }
  return entries;
}

export function mergeMacManifests({ arm64, x64 }) {
  const version = field(x64, "version");
  if (field(arm64, "version") !== version) {
    throw new Error("The macOS builds have different versions");
  }
  const entries = [];
  for (const type of ["zip", "dmg"]) {
    for (const [arch, manifest] of Object.entries({ x64, arm64 })) {
      const name = `Pond-${version}-${arch}.${type}`;
      const entry = files(manifest).find(({ url }) => url === name);
      if (!entry) throw new Error(`The ${arch} build has no ${name}`);
      entries.push(entry.text);
    }
  }
  for (const [arch, manifest] of Object.entries({ x64, arm64 })) {
    if (files(manifest).length !== 2) {
      throw new Error(`The ${arch} build lists more than its ZIP and DMG`);
    }
  }
  return `version: ${version}
files:
${entries.join("\n")}
path: ${field(x64, "path")}
sha512: ${field(x64, "sha512")}
releaseDate: ${field(x64, "releaseDate")}
`;
}

if (resolve(process.argv[1] ?? "") === import.meta.filename) {
  const [arm64, x64, output] = process.argv.slice(2);
  if (!output) {
    throw new Error(
      "Usage: node scripts/merge-mac-manifests.mjs <arm64.yml> <x64.yml> <output.yml>",
    );
  }
  writeFileSync(
    output,
    mergeMacManifests({
      arm64: readFileSync(arm64, "utf8"),
      x64: readFileSync(x64, "utf8"),
    }),
  );
}
