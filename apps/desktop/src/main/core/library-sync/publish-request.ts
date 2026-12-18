import { randomBytes } from "node:crypto";
import {
  copyFile,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import {
  MCP_DEVICE,
  REQUEST_FILE,
  REQUESTS_DIR,
  isPlainName,
  readRequest,
} from "./request-format";
import type { SaveRequest } from "./request-format";

export type Capture = { url: string } | { filePath: string };

export async function captureFileName(path: string) {
  const name = basename(path);
  if (
    !isAbsolute(path) ||
    !isPlainName(name) ||
    name.toLowerCase() === REQUEST_FILE ||
    !(await lstat(path)).isFile()
  )
    throw new Error("Choose a regular, visible file.");
  return name;
}

async function requestDirectory(root: string) {
  const dir = join(root, REQUESTS_DIR);
  try {
    if (!(await lstat(dir)).isDirectory())
      throw new Error("Invalid requests directory.");
    return dir;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT")
      return null;
    throw error;
  }
}

export async function pendingRequests(root: string) {
  const dir = await requestDirectory(root);
  const pending: Array<SaveRequest & { requestId: string }> = [];
  if (!dir) return pending;
  for (const requestId of await readdir(dir)) {
    if (!isPlainName(requestId)) continue;
    const request = await readRequest(join(dir, requestId));
    if (request !== "pending" && request !== "invalid")
      pending.push({ requestId, ...request });
  }
  return pending;
}

/** Serialize link lookup and publication across concurrent calls on this server. */
let links = Promise.resolve();
export function publishRequest(
  root: string,
  capture: Capture,
  authorize: () => Promise<void>,
) {
  if ("filePath" in capture) return publish(root, capture, authorize);
  const result = links.then(() => publish(root, capture, authorize));
  links = result.then(
    () => {},
    () => {},
  );
  return result;
}

async function publish(
  root: string,
  capture: Capture,
  authorize: () => Promise<void>,
) {
  const createdAt = new Date().toISOString();
  const request: SaveRequest =
    "url" in capture
      ? { kind: "link", url: capture.url, createdAt, deviceName: MCP_DEVICE }
      : {
          kind: "files",
          files: [await captureFileName(capture.filePath)],
          createdAt,
          deviceName: MCP_DEVICE,
        };
  if (request.kind === "link") {
    const existing = (await pendingRequests(root)).find(
      (item) => item.kind === "link" && item.url === request.url,
    );
    if (existing) return existing.requestId;
  }
  const id = randomBytes(16).toString("hex");
  const dir = join(root, REQUESTS_DIR);
  if (!(await requestDirectory(root))) {
    try {
      await mkdir(dir);
    } catch (error) {
      if (!(await requestDirectory(root))) throw error;
    }
  }
  const stage = await mkdtemp(join(dir, ".mcp-"));
  const target = join(dir, id);
  try {
    if ("filePath" in capture)
      await copyFile(capture.filePath, join(stage, basename(capture.filePath)));
    await writeFile(join(stage, REQUEST_FILE), JSON.stringify(request), {
      flag: "wx",
    });
    await authorize();
    await rename(stage, target);
    return id;
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
