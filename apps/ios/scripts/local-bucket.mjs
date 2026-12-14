#!/usr/bin/env node
import {
  mkdirSync,
  readdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
/**
 * Serves a folder as a small S3-style bucket, for trying the iPhone app in the simulator
 * without a cloud account. `<folder>/<bucket>/<key>` is the object `<key>` in `<bucket>`.
 * It answers GET, HEAD and PUT on objects and ListObjectsV2 with a delimiter. It doesn't
 * check signatures, so use it only on your own machine.
 *
 *   node apps/ios/scripts/local-bucket.mjs <folder> [port] [host]
 *
 * It listens on 127.0.0.1 unless given a host. `0.0.0.0` lets an iPhone on the same
 * Wi-Fi reach it, and so anyone else on that network.
 *
 * The desktop proof scenario writes such a folder with `POND_PROOF_BUCKET_DUMP=<folder>`.
 */
import { createServer } from "node:http";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? ".");
const port = Number(process.argv[3] ?? 9100);
const host = process.argv[4] ?? "127.0.0.1";

function xmlError(response, status, code, message) {
  response.writeHead(status, { "content-type": "application/xml" });
  response.end(
    `<Error><Code>${code}</Code><Message>${message}</Message></Error>`,
  );
}

function keysUnder(folder, prefix = "") {
  let names;
  try {
    names = readdirSync(path.join(folder, prefix), { withFileTypes: true });
  } catch {
    return [];
  }
  return names.flatMap((entry) => {
    const key = prefix ? `${prefix}/${entry.name}` : entry.name;
    return entry.isDirectory() ? keysUnder(folder, key) : [key];
  });
}

const server = createServer((request, response) => {
  const url = new URL(request.url, "http://bucket");
  const [, bucket = "", ...rest] = url.pathname.split("/");
  const key = rest.map(decodeURIComponent).join("/");
  const folder = path.join(root, decodeURIComponent(bucket));
  const file = path.join(folder, key);
  if (
    !bucket ||
    !file.startsWith(folder) ||
    !statSync(folder, { throwIfNoEntry: false })
  ) {
    xmlError(response, 404, "NoSuchBucket", "The bucket doesn't exist.");
    return;
  }
  console.log(`${request.method} /${bucket}/${key}${url.search}`);
  if (request.method === "GET" && !key) {
    const prefix = url.searchParams.get("prefix") ?? "";
    const folders = new Set();
    for (const name of keysUnder(folder)) {
      if (!name.startsWith(prefix)) continue;
      const slash = name.indexOf("/", prefix.length);
      if (slash !== -1) folders.add(name.slice(0, slash + 1));
    }
    const prefixes = [...folders]
      .sort((a, b) => a.localeCompare(b))
      .map(
        (found) => `<CommonPrefixes><Prefix>${found}</Prefix></CommonPrefixes>`,
      )
      .join("");
    response.writeHead(200, { "content-type": "application/xml" });
    response.end(
      `<ListBucketResult><IsTruncated>false</IsTruncated>${prefixes}</ListBucketResult>`,
    );
    return;
  }
  if (request.method === "PUT") {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, Buffer.concat(chunks));
      response.writeHead(200);
      response.end();
    });
    return;
  }
  let body;
  try {
    body = readFileSync(file);
  } catch {
    xmlError(response, 404, "NoSuchKey", "The key doesn't exist.");
    return;
  }
  response.writeHead(200, { "content-length": body.length });
  response.end(request.method === "HEAD" ? undefined : body);
});

server.listen(port, host, () => {
  console.log(`Serving ${root} at http://${host}:${port}`);
});
