// Uploads files to the draft release the release workflow's `draft` job made,
// addressed by its id. Release ids resolve at once, while the release list and
// tag lookups electron-builder and `gh release upload` rely on can miss a new
// draft for many minutes. A file already attached under the same name is
// replaced, so a rerun of a platform job is safe.
import { openAsBlob } from "node:fs";
import { basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const [releaseId, ...files] = process.argv.slice(2);
const repository = process.env.GITHUB_REPOSITORY;
const token = process.env.GH_TOKEN;

if (!/^\d+$/.test(releaseId ?? "") || files.length === 0) {
  throw new Error(
    "Usage: node scripts/upload-release-assets.mjs <release-id> <file>...",
  );
}
if (!repository || !token) {
  throw new Error("GITHUB_REPOSITORY and GH_TOKEN must be set");
}

const api = `https://api.github.com/repos/${repository}`;
const headers = {
  Accept: "application/vnd.github+json",
  Authorization: `Bearer ${token}`,
  "X-GitHub-Api-Version": "2022-11-28",
};
const attempts = 3;

async function request(url, init = {}) {
  const response = await fetch(url, {
    ...init,
    headers: { ...headers, ...init.headers },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(
      `${init.method ?? "GET"} ${url} answered ${response.status}: ${body}`,
    );
  }
  return response.status === 204 ? null : response.json();
}

async function listAssets() {
  const assets = [];
  for (let page = 1; ; page += 1) {
    const batch = await request(
      `${api}/releases/${releaseId}/assets?per_page=100&page=${page}`,
    );
    assets.push(...batch);
    if (batch.length < 100) return assets;
  }
}

async function upload(path) {
  const name = basename(path);
  const blob = await openAsBlob(path);
  for (let attempt = 1; ; attempt += 1) {
    try {
      // A failed upload can leave a partial asset behind, so look again on
      // every attempt.
      const existing = (await listAssets()).find(
        (asset) => asset.name === name,
      );
      if (existing) {
        await request(`${api}/releases/assets/${existing.id}`, {
          method: "DELETE",
        });
      }
      await request(
        `https://uploads.github.com/repos/${repository}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/octet-stream" },
          body: blob,
        },
      );
      console.log(`Uploaded ${name} (${blob.size} bytes)`);
      return;
    } catch (error) {
      if (attempt >= attempts) throw error;
      console.warn(`Upload of ${name} failed, retrying: ${error.message}`);
      await sleep(attempt * 10_000);
    }
  }
}

const release = await request(`${api}/releases/${releaseId}`);
if (!release.draft) {
  throw new Error(
    `Release ${releaseId} (${release.tag_name}) is already published; platform jobs only upload to drafts`,
  );
}
if (
  process.env.GITHUB_REF_NAME &&
  release.tag_name !== process.env.GITHUB_REF_NAME
) {
  throw new Error(
    `Release ${releaseId} is for ${release.tag_name}, not ${process.env.GITHUB_REF_NAME}`,
  );
}

for (const path of files) {
  await upload(path);
}
