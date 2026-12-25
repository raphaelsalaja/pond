import { createHash, randomBytes } from "node:crypto";
import { constants, createWriteStream } from "node:fs";
import {
  open,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  rename,
  rm,
  stat,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, isAbsolute, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { PondError } from "../../lib/pond-error";
import { isProcessAlive } from "../../single-instance";
import { machineId } from "./machine-id";
import {
  MCP_DEVICE,
  REQUEST_FILE,
  REQUESTS_DIR,
  isPlainName,
  readRequest,
} from "./request-format";
import type { SaveRequest } from "./request-format";

export type Capture = { url: string } | { filePath: string };

function invalidFile() {
  return new PondError(
    "invalid_request",
    "Provide an absolute path to an existing, readable, non-hidden regular file. Symbolic links and request.json are not supported.",
  );
}

export async function validateCaptureFile(path: string) {
  const name = basename(path);
  if (
    !isAbsolute(path) ||
    !isPlainName(name) ||
    name.toLowerCase() === REQUEST_FILE
  )
    throw invalidFile();
  const stat = await lstat(path).catch(() => null);
  if (!stat?.isFile()) throw invalidFile();
  return stat;
}

async function copyCapture(
  path: string,
  target: string,
  expected: Awaited<ReturnType<typeof validateCaptureFile>>,
) {
  /** Pin the checked file through the copy, even if the path is replaced. */
  const source = await open(
    path,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch(() => null);
  if (!source) throw invalidFile();
  try {
    const stat = await source.stat();
    if (
      !stat.isFile() ||
      stat.dev !== expected.dev ||
      stat.ino !== expected.ino
    )
      throw invalidFile();
    await pipeline(
      source.createReadStream({ autoClose: false }),
      createWriteStream(target, { flags: "wx" }),
    );
  } finally {
    await source.close();
  }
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

/** A synced folder can belong to a live writer on another machine. Only local PIDs are meaningful here. */
async function stageRequest(dir: string, authorize: () => Promise<void>) {
  const machine = machineId();
  if (!machine) return mkdtemp(join(dir, ".mcp-"));
  const host = createHash("sha256")
    .update(machine)
    .update(dir)
    .digest("hex")
    .slice(0, 24);
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const owner = /^\.mcp-([a-f0-9]{24})-([1-9]\d{0,9})-[a-zA-Z0-9]{6}$/.exec(
      entry.name,
    );
    if (owner?.[1] !== host) continue;
    const pid = Number(owner[2]);
    if (pid > 2_147_483_647 || isProcessAlive(pid)) continue;
    await authorize();
    await rm(join(dir, entry.name), { recursive: true, force: true });
  }
  return mkdtemp(join(dir, `.mcp-${host}-${process.pid}-`));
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
  const file =
    "filePath" in capture
      ? {
          path: capture.filePath,
          stat: await validateCaptureFile(capture.filePath),
        }
      : null;
  const createdAt = new Date().toISOString();
  const request: SaveRequest =
    "url" in capture
      ? { kind: "link", url: capture.url, createdAt, deviceName: MCP_DEVICE }
      : {
          kind: "files",
          files: [basename(capture.filePath)],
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
    const { atime, mtime } = await stat(root);
    try {
      await mkdir(dir);
      /** A newer root marks the closed Library's index stale, but a queue changes nothing it holds. */
      await utimes(root, atime, mtime);
    } catch (error) {
      if (!(await requestDirectory(root))) throw error;
    }
  }
  const stage = await stageRequest(dir, authorize);
  const target = join(dir, id);
  try {
    if (file)
      await copyCapture(file.path, join(stage, basename(file.path)), file.stat);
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
