#!/usr/bin/env node

/** Packaging needs both Mac architectures; development needs only the true-arm ffprobe fallback. */

import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { gunzipSync } from "node:zlib";

const root = resolve(import.meta.dirname, "..");
const ARCHS = [
  { arch: "arm64", slice: "arm64" },
  { arch: "x64", slice: "x86_64" },
];
const TOOLS = ["ffmpeg", "ffprobe"];

export function macAvFetchTargets({
  dev = false,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  if (platform !== "darwin") return [];
  if (dev) {
    return arch === "arm64"
      ? [{ arch: "arm64", slice: "arm64", tool: "ffprobe" }]
      : [];
  }
  return ARCHS.flatMap(({ arch: targetArch, slice }) =>
    TOOLS.map((tool) => ({ arch: targetArch, slice, tool })),
  );
}

async function fetchTargets(targets) {
  if (targets.length === 0) return;
  const config = createRequire(import.meta.url)("ffmpeg-static/package.json")[
    "ffmpeg-static"
  ];
  const release =
    process.env[config["binary-release-tag-env-var"]] ||
    config["binary-release-tag"];
  for (const { arch, slice, tool } of targets) {
    const dir = resolve(root, "vendor/ffmpeg", `darwin-${arch}`);
    const binary = join(dir, tool);
    const marker = join(dir, `${tool}-release`);
    if (readText(marker) === release && hasSlice(binary, slice)) continue;

    const url = `https://github.com/eugeneware/ffmpeg-static/releases/download/${release}/${tool}-darwin-${arch}.gz`;
    const response = await fetch(url);
    if (!response.ok) fail(`${url} answered ${response.status}`);
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      binary,
      gunzipSync(Buffer.from(await response.arrayBuffer())),
    );
    chmodSync(binary, 0o755);
    if (!hasSlice(binary, slice)) fail(`${binary} has no ${slice} slice`);
    writeFileSync(marker, release);
    console.log(`[pond] ${tool} ${release} darwin-${arch} ok`);
  }
}

function readText(path) {
  return existsSync(path) ? readFileSync(path, "utf8").trim() : null;
}

function hasSlice(path, slice) {
  if (!existsSync(path)) return false;
  const result = spawnSync("lipo", ["-archs", path], { encoding: "utf8" });
  return (
    result.status === 0 && result.stdout.trim().split(/\s+/).includes(slice)
  );
}

function fail(message) {
  console.error(`[pond] av binary fetch failed: ${message}`);
  process.exit(1);
}

const invokedPath = process.argv[1] ? resolve(process.argv[1]) : "";
if (import.meta.filename === invokedPath) {
  await fetchTargets(
    macAvFetchTargets({ dev: process.argv.includes("--dev") }),
  );
}
