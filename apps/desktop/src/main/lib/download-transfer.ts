import type {
  DownloadTransfer,
  ReportDownloadActivity,
} from "@shared/download-activity";

export interface TransferOptions {
  signal?: AbortSignal;
  reportActivity?: ReportDownloadActivity;
}

export type MediaFetcher = (
  url: string,
  init: RequestInit,
) => Promise<Response>;

/** Files are held in memory on their way to a save or folder. */
export const MAX_FILE_BYTES = 256 * 1024 * 1024;

const EXTENSIONS = new Map(
  Object.entries({
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/gif": "gif",
    "image/webp": "webp",
    "image/avif": "avif",
    "image/svg+xml": "svg",
    "image/heic": "heic",
    "application/pdf": "pdf",
    "application/zip": "zip",
    "application/json": "json",
    "text/plain": "txt",
    "text/csv": "csv",
    "audio/mpeg": "mp3",
    "audio/mp4": "m4a",
    "audio/wav": "wav",
    "video/mp4": "mp4",
    "video/webm": "webm",
    "video/quicktime": "mov",
  }),
);

export function mimeOf(headers: Headers): string | null {
  return (
    headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() || null
  );
}

function decoded(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function dispositionName(headers: Headers): string | null {
  const value = headers.get("content-disposition");
  if (!value) return null;
  const encoded = /filename\*\s*=\s*(?:[\w-]+'[\w-]*')?"?([^";]+)"?/i.exec(
    value,
  )?.[1];
  if (encoded) return decoded(encoded.trim());
  return /filename\s*=\s*"?([^";]+)"?/i.exec(value)?.[1]?.trim() || null;
}

export function fileNameOf(url: string, headers: Headers): string {
  const parsed = new URL(url);
  const segment = decoded(
    parsed.pathname.split("/").filter(Boolean).at(-1) ?? "",
  );
  const name = dispositionName(headers) || segment || parsed.hostname;
  if (/\.[a-z0-9]{1,8}$/i.test(name)) return name;
  const mime = mimeOf(headers);
  /** Image CDNs like Twitter's put the format in the query instead of the path. */
  const format = parsed.searchParams.get("format");
  const extension =
    (mime ? EXTENSIONS.get(mime) : undefined) ??
    (format && /^[a-z0-9]{2,5}$/i.test(format) ? format : null);
  return extension ? `${name}.${extension}` : name;
}

export class DownloadSizeError extends Error {
  constructor() {
    super("Download exceeds the file size limit");
    this.name = "DownloadSizeError";
  }
}

export async function fetchDownload(
  args: TransferOptions & {
    url: string;
    fileIndex: number;
    fileCount: number;
    maxBytes: number;
    imageMaxBytes?: number | null;
    fetcher?: MediaFetcher;
  },
): Promise<{ response: Response; bytes: Buffer | null }> {
  const startedAt = Date.now();
  const idleController = new AbortController();
  const signal = AbortSignal.any([
    idleController.signal,
    ...(args.signal ? [args.signal] : []),
  ]);
  let idleTimer: ReturnType<typeof setTimeout> | undefined;
  function resetIdleTimer() {
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      idleController.abort(
        new DOMException(
          "Download received no data for 30 seconds",
          "TimeoutError",
        ),
      );
    }, 30_000);
  }
  const transfer: DownloadTransfer = {
    fileIndex: args.fileIndex,
    fileCount: args.fileCount,
    state: "requesting",
    startedAt,
    updatedAt: startedAt,
    request: { method: "GET", host: new URL(args.url).hostname },
  };
  function report(phase: "requesting" | "receiving" | "processing") {
    transfer.updatedAt = Date.now();
    args.reportActivity?.({ phase, transfer: structuredClone(transfer) });
  }
  report("requesting");
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    signal.throwIfAborted();
    resetIdleTimer();
    const response = await (args.fetcher ?? fetch)(args.url, {
      method: "GET",
      redirect: "follow",
      signal,
    });
    resetIdleTimer();
    const mime = response.headers.get("content-type")?.split(";")[0]?.trim();
    transfer.request = {
      method: "GET",
      host: new URL(response.url || args.url).hostname,
      status: response.status,
      responseMs: Date.now() - startedAt,
      contentType: mime,
    };
    report("requesting");
    if (!response.ok) {
      await response.body?.cancel();
      transfer.state = "failed";
      report("processing");
      return { response, bytes: null };
    }
    const maxBytes =
      mime?.startsWith("image/") && args.imageMaxBytes && args.imageMaxBytes > 0
        ? Math.min(args.imageMaxBytes, args.maxBytes)
        : args.maxBytes;
    const length = Number(response.headers.get("content-length"));
    /** Fetch decodes compressed responses, so their wire length is not a body-byte total. */
    if (
      length > 0 &&
      Number.isFinite(length) &&
      !response.headers.get("content-encoding")
    ) {
      transfer.totalBytes = length;
      if (length > maxBytes) {
        await response.body?.cancel();
        throw new DownloadSizeError();
      }
    }
    const chunks: Array<Uint8Array> = [];
    let received = 0;
    let speedSampleAt = Date.now();
    let speedSampleBytes = 0;
    reader = response.body?.getReader();
    if (reader) {
      while (true) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        signal.throwIfAborted();
        if (value.byteLength === 0) continue;
        resetIdleTimer();
        const now = Date.now();
        transfer.request.firstByteMs ??= now - startedAt;
        received += value.byteLength;
        if (received > maxBytes) throw new DownloadSizeError();
        chunks.push(value);
        transfer.state = "receiving";
        transfer.receivedBytes = received;
        const elapsed = now - speedSampleAt;
        if (elapsed >= 500) {
          transfer.bytesPerSecond =
            (received - speedSampleBytes) / (elapsed / 1000);
          speedSampleAt = now;
          speedSampleBytes = received;
        }
        transfer.etaSeconds =
          transfer.totalBytes && transfer.bytesPerSecond
            ? Math.max(0, transfer.totalBytes - received) /
              transfer.bytesPerSecond
            : undefined;
        report("receiving");
      }
    }
    signal.throwIfAborted();
    transfer.state = "completed";
    transfer.receivedBytes = received;
    transfer.bytesPerSecond = undefined;
    transfer.etaSeconds = undefined;
    report("processing");
    return { response, bytes: Buffer.concat(chunks, received) };
  } catch (error) {
    if (reader) await reader.cancel().catch(() => {});
    transfer.state = "failed";
    transfer.bytesPerSecond = undefined;
    transfer.etaSeconds = undefined;
    report("processing");
    throw error;
  } finally {
    clearTimeout(idleTimer);
    reader?.releaseLock();
  }
}
