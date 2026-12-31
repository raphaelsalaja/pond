import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { extname, join, resolve } from "node:path";
import { app, net, protocol } from "electron";
import log from "electron-log/main.js";
import mime from "mime-types";
import {
  EXCERPT_FILES_HOST,
  POND_PROTOCOL,
  RENDER_CARD_PAYLOAD_HOST,
} from "../shared/constants";
import { splitMediaHost } from "../shared/media-library";
import { EXCERPTS_DIR } from "./core/excerpts/format";
import { inLibraryBeside } from "./core/open-library";
import { renderCardPayloadResponse } from "./core/render-card/payload-store";
import { readLibraryMediaRange } from "./core/storage/library-media-storage";
import { getOrCreateThumbnail, resolveCardThumbnail } from "./core/thumbnail";
import { VIDEO_CACHE_HOST } from "./core/video-preview-proxy";
import { labelWork } from "./lib/main-thread-work";
import { isPathInside } from "./lib/path-identity";
import { canonicalPondSaveId } from "./lib/pond-url";
import { clampThumbWidth } from "./lib/thumbnail";
import { webByteStream } from "./lib/web-stream";
import { libraryOfMediaKey } from "./lib/window-libraries";
import { libraryRoot, resolvePaths, saveFile } from "./paths";

const ONE_YEAR_SECONDS = 31_536_000;

const META_HOST = "_meta";
const META_DIR = "_meta";

const REPLAY_HOST = "_replay";
const REPLAY_ASSETS = new Map([
  ["index.html", "index.html"],
  ["ui.js", "ui.js"],
  ["replay/ui.js", "ui.js"],
  ["replay/sw.js", "sw.js"],
]);

function replayAssetsDir(): string | null {
  const roots = [
    process.resourcesPath ? join(process.resourcesPath, "replay") : "",
    join(app.getAppPath(), "resources", "replay"),
  ].filter(Boolean);
  for (const root of roots) {
    if (existsSync(join(root, "index.html"))) return root;
  }
  return null;
}

const EXCERPT_IMAGE_PATH =
  /^[0-9A-HJKMNP-TV-Z]{26}\.files\/[A-Za-z0-9][A-Za-z0-9._-]{0,120}$/;

export function registerScheme() {
  protocol.registerSchemesAsPrivileged([
    /** Pond's own page loads over `file:`. Chromium keeps its compiled scripts between launches only when told to. */
    { scheme: "file", privileges: { standard: true, codeCache: true } },
    {
      scheme: POND_PROTOCOL,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        stream: true,
        corsEnabled: true,
        /** wabac.js replays archives through a service worker registered from pond://_replay. */
        allowServiceWorkers: true,
      },
    },
  ]);
}

export function registerProtocol() {
  protocol.handle(POND_PROTOCOL, (request) =>
    labelWork("pond-protocol", () => servePondUrl(request)),
  );
  void net;
}

/**
 * Serves a `pond://` file from the Library its address names: one shown beside the first
 * window's when the host carries that Library's key, else the first window's.
 */
export async function servePondUrl(request: Request): Promise<Response> {
  let libraryKey: string | null;
  try {
    ({ libraryKey } = splitMediaHost(new URL(request.url).hostname));
  } catch {
    return new Response("bad request", { status: 400 });
  }
  if (libraryKey === null) return servePondFile(request);
  const libraryId = libraryOfMediaKey(libraryKey);
  if (libraryId === null) return new Response("not found", { status: 404 });
  try {
    return await inLibraryBeside(libraryId, () => servePondFile(request));
  } catch {
    /** Its Library has closed. The first window's is never read in its place. */
    return new Response("not found", { status: 404 });
  }
}

async function servePondFile(request: Request): Promise<Response> {
  try {
    const url = new URL(request.url);
    const { host } = splitMediaHost(url.hostname);
    const file = decodeURIComponent(url.pathname.replace(/^\//, ""));
    if (!host || !file) {
      return new Response("bad request", { status: 400 });
    }
    if (host === RENDER_CARD_PAYLOAD_HOST) {
      return renderCardPayloadResponse(file, request.method);
    }
    const { resolved, root } = resolveTarget(host, file);
    if (!root || !isPathInside(root, resolved)) {
      return new Response("forbidden", { status: 403 });
    }

    const version = url.searchParams.get("v");
    let target = resolved;
    let immutable = version !== null;

    const previewParam = url.searchParams.get("preview");
    const widthParam =
      previewParam ?? url.searchParams.get("tw") ?? url.searchParams.get("w");
    if (host !== META_HOST && host !== EXCERPT_FILES_HOST && widthParam) {
      const width = clampThumbWidth(Number(widthParam));
      if (width !== null) {
        const saveId = canonicalPondSaveId(host);
        const request = {
          saveId,
          sourcePath: resolved,
          width,
          version,
        };
        if (previewParam) {
          const thumb = await getOrCreateThumbnail({
            ...request,
            priority: "foreground",
          });
          if (thumb) {
            target = thumb.path;
            immutable = true;
          }
        } else {
          const card = await resolveCardThumbnail(request);
          target = card.path;
          immutable = card.immutable;
        }
      }
    }

    const info = await stat(target);
    if (!info.isFile()) {
      return new Response("not found", { status: 404 });
    }

    /** Library media is stored as plain files, so this one stat gives the size too. */
    const total = info.size;
    const ext = extname(target).toLowerCase();
    const contentType = mime.contentType(ext) || "application/octet-stream";

    const headers = new Headers();
    headers.set("content-type", contentType);
    headers.set("accept-ranges", "bytes");
    /** ACAO header so the renderer can read bytes into a canvas without tainting it. */
    headers.set("access-control-allow-origin", "*");
    headers.set(
      "cache-control",
      immutable
        ? `public, max-age=${ONE_YEAR_SECONDS}, immutable`
        : "public, max-age=600",
    );

    const rangeHeader = request.headers.get("range");
    if (rangeHeader) {
      const m = /^bytes=(\d+)-(\d*)$/i.exec(rangeHeader.trim());
      if (!m) {
        headers.set("content-range", `bytes */${total}`);
        return new Response("invalid range", { status: 416, headers });
      }
      const start = Number(m[1]);
      const end =
        m[2] && m[2].length > 0 ? Math.min(Number(m[2]), total - 1) : total - 1;
      if (
        !Number.isFinite(start) ||
        !Number.isFinite(end) ||
        start > end ||
        start < 0 ||
        start >= total
      ) {
        headers.set("content-range", `bytes */${total}`);
        return new Response("range not satisfiable", {
          status: 416,
          headers,
        });
      }
      const length = end - start + 1;
      headers.set("content-range", `bytes ${start}-${end}/${total}`);
      headers.set("content-length", String(length));
      return new Response(
        request.method === "HEAD" ? null : fileBody(target, start, end),
        { status: 206, headers },
      );
    }

    headers.set("content-length", String(total));
    return new Response(
      request.method === "HEAD" ? null : fileBody(target, 0, total - 1),
      {
        status: 200,
        headers,
      },
    );
  } catch (error) {
    const isMissing =
      error instanceof Error && /ENOENT/.test(error.message ?? "");
    if (isMissing) {
      log.debug("[pond://] not found", request.url);
    } else {
      log.warn("[pond://] resolve failed", request.url, error);
    }
    return new Response("not found", { status: 404 });
  }
}

function fileBody(path: string, start: number, end: number) {
  return webByteStream(
    readLibraryMediaRange({ path, start, endExclusive: end + 1 }),
  );
}

interface ProtocolTarget {
  resolved: string;
  root: string | null;
}

function resolveTarget(host: string, file: string): ProtocolTarget {
  if (host === META_HOST) {
    const base = join(libraryRoot(), META_DIR);
    return { resolved: resolve(join(base, file)), root: base };
  }
  if (host === REPLAY_HOST) {
    const base = replayAssetsDir();
    const asset = base ? REPLAY_ASSETS.get(file) : undefined;
    if (!base || !asset) {
      return { resolved: "", root: null };
    }
    return { resolved: join(base, asset), root: base };
  }
  if (host === EXCERPT_FILES_HOST) {
    /** Only a snapshot's own images. The Excerpt files themselves are read through IPC. */
    if (!EXCERPT_IMAGE_PATH.test(file)) return { resolved: "", root: null };
    const base = join(libraryRoot(), EXCERPTS_DIR);
    return { resolved: resolve(join(base, file)), root: base };
  }
  if (host === VIDEO_CACHE_HOST) {
    const base = join(libraryRoot(), VIDEO_CACHE_HOST);
    return { resolved: resolve(join(base, file)), root: base };
  }
  return {
    resolved: resolve(saveFile(canonicalPondSaveId(host), file)),
    root: resolvePaths().savesDir,
  };
}
