import { existsSync } from "node:fs";
import { join } from "node:path";
import type { RenderedPost, XPost } from "@pond/render";
import type { Capture } from "@pond/schema/raw";
import type { TweetCardData } from "@shared/tweet-card";
import { app, utilityProcess } from "electron";
import log from "electron-log/main.js";
import sharp from "sharp";
import { resolveMainOut } from "../../lib/resolve-preload";
import { captureToBlueskyPost } from "./bluesky-post";
import { PostRenderResponseSchema } from "./contract";
import { createPostRenderHost } from "./host-core";
import type { PostRenderHost, PostRenderProcess } from "./host-core";
import { cardDataToThreadsPost } from "./threads-post";
import { captureToXPost } from "./x-post";

/** Matches the React card, so thumbnails keep their size whichever renderer drew them. */
const POST_WIDTH = 550;
/** threads.com's post column, so media sizes and the carousel's cut-off tile match the site. */
const THREADS_WIDTH = 640;
const DPR = 2;

let reportedMissing = false;

function resourcesDir(): string | null {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, "render")]
    : [
        join(app.getAppPath(), "resources", "render"),
        join(process.cwd(), "resources", "render"),
      ];
  const found = candidates.find((dir) =>
    existsSync(join(dir, "pond-render.wasm")),
  );
  if (!found && !reportedMissing) {
    reportedMissing = true;
    log.warn(
      "[pond render-post] no pond-render.wasm; X and Threads use the React card and Bluesky gets none. Run `node packages/render/scripts/build.mjs`.",
      candidates,
    );
  }
  return found ?? null;
}

/** Arial, Apple Color Emoji and Hiragino are read from macOS; Pond may not ship them. */
function spawnWorker(dir: string): PostRenderProcess {
  if (!app.isReady()) {
    throw new Error("The post render worker requires Electron to be ready.");
  }
  const child = utilityProcess.fork(
    resolveMainOut("post-render-worker.js"),
    [
      join(dir, "pond-render.wasm"),
      join(dir, "fonts"),
      join(app.getPath("userData"), "render-cache"),
    ],
    { serviceName: "Pond Post Renderer", stdio: ["ignore", "ignore", "pipe"] },
  );
  child.stderr?.on("data", (chunk: Buffer) => {
    log.warn("[pond render-post] worker stderr", String(chunk).trim());
  });
  return {
    onMessage: (listener) => {
      child.on("message", (message) => {
        const response = PostRenderResponseSchema.safeParse(message);
        if (response.success) listener(response.data);
      });
    },
    onExit: (listener) => {
      child.on("exit", listener);
    },
    postMessage: (request) => child.postMessage(request),
    kill: () => child.kill(),
  };
}

let host: PostRenderHost | null = null;

/** Without a build there is nothing to start, so one built later is picked up without a restart. */
function getHost(): PostRenderHost | null {
  if (process.platform !== "darwin") return null;
  if (host) return host;
  const dir = resourcesDir();
  if (!dir) return null;
  host = createPostRenderHost({
    spawn: () => spawnWorker(dir),
    warn: (message, detail) =>
      log.warn(`[pond render-post] ${message}`, detail ?? ""),
  });
  return host;
}

/** Kills the render worker so quitting never waits on a post render. */
export function disposePostRenderHost(): void {
  host?.dispose();
}

async function sizeOf(
  data: string,
): Promise<{ width: number; height: number } | null> {
  const comma = data.indexOf(",");
  if (comma < 0) return null;
  try {
    const meta = await sharp(
      Buffer.from(data.slice(comma + 1), "base64"),
    ).metadata();
    return meta.width && meta.height
      ? { width: meta.width, height: meta.height }
      : null;
  } catch {
    return null;
  }
}

/** xeet lays media out from its declared size, which captures sometimes lack. */
async function fillImageSizes(post: XPost): Promise<void> {
  const boxes = [
    ...(post.media ?? []),
    ...(post.quote?.media ?? []),
    ...Object.values(post.links ?? {}).flatMap((link) =>
      link.image ? [link.image] : [],
    ),
  ];
  await Promise.all(
    boxes.map(async (box) => {
      if ((box.width > 0 && box.height > 0) || !box.data) return;
      const size = await sizeOf(box.data);
      if (size) Object.assign(box, size);
    }),
  );
  if (post.media) {
    post.media = post.media.filter((m) => m.width > 0 && m.height > 0);
  }
  if (post.quote?.media) {
    post.quote.media = post.quote.media.filter(
      (m) => m.width > 0 && m.height > 0,
    );
  }
}

/** Draws an X save the way x.com's post page does, or null to fall back to the React card. */
export async function renderXPostPng(
  capture: Capture | null | undefined,
  fallbackAuthor: string | null | undefined,
  scheme: "light" | "dark",
): Promise<RenderedPost | null> {
  if (!capture) return null;
  const post = captureToXPost(capture, fallbackAuthor);
  if (!post) return null;
  const renderHost = getHost();
  if (!renderHost) return null;
  await fillImageSizes(post);
  return renderHost.render({
    source: "twitter",
    post,
    options: {
      surface: "web-detail",
      theme: scheme,
      width: POST_WIDTH,
      dpr: DPR,
    },
  });
}

/** Draws the Threads card's data natively, or null to fall back to the React card. */
export async function renderThreadsPostPng(
  data: TweetCardData,
  scheme: "light" | "dark",
): Promise<RenderedPost | null> {
  const post = cardDataToThreadsPost(data);
  if (!post) return null;
  return (
    getHost()?.render({
      source: "threads",
      post,
      options: { theme: scheme, width: THREADS_WIDTH, dpr: DPR },
    }) ?? null
  );
}

/** Draws a Bluesky save the way bsky.app's post page shows it to a logged-out reader. */
export async function renderBlueskyPostPng(
  capture: Capture | null | undefined,
  fallbackAuthor: string | null | undefined,
  scheme: "light" | "dark",
): Promise<RenderedPost | null> {
  if (!capture) return null;
  const post = captureToBlueskyPost(capture, fallbackAuthor);
  return (
    getHost()?.render({
      source: "bluesky",
      post,
      options: { theme: scheme, width: POST_WIDTH, dpr: DPR },
    }) ?? null
  );
}
