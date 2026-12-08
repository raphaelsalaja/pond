import { createConnection } from "node:net";
import { nativeResponseSchema } from "@pond/schema/native";
import type { NativeRequest, NativeResponse } from "@pond/schema/native";
import { encodeFrame, tryDecodeFrame } from "./frame";

const CLOSED_SOCKET_CODES = new Set(["ENOENT", "ECONNREFUSED"]);

/** Thrown when nothing listens on the socket, which means Pond isn't running. */
export class NativeHostClosed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "NativeHostClosed";
  }
}

export function isNativeHostClosed(value: unknown): value is NativeHostClosed {
  return (
    typeof value === "object" &&
    value !== null &&
    "name" in value &&
    value.name === "NativeHostClosed"
  );
}

/** Sends one request to a running Pond over its per-user native socket. */
export function requestNative(
  path: string,
  request: NativeRequest,
  timeoutMs: number,
): Promise<NativeResponse> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    const chunks: Array<Buffer> = [];
    let connected = false;
    socket.setTimeout(timeoutMs, () =>
      socket.destroy(new Error("Pond didn't answer in time.")),
    );
    socket.once("connect", () => {
      connected = true;
      socket.write(encodeFrame(request));
    });
    socket.on("data", (chunk) => {
      chunks.push(chunk);
      const decoded = tryDecodeFrame(Buffer.concat(chunks));
      if (decoded.status === "need-more") return;
      socket.end();
      const reply =
        decoded.status === "ok"
          ? nativeResponseSchema.safeParse(decoded.value)
          : null;
      if (reply?.success) resolve(reply.data);
      else reject(new Error("Pond sent an unreadable reply."));
    });
    socket.once("error", (error: NodeJS.ErrnoException) =>
      reject(
        !connected && error.code && CLOSED_SOCKET_CODES.has(error.code)
          ? new NativeHostClosed(error.message)
          : error,
      ),
    );
    socket.once("close", () =>
      reject(new Error("Pond closed the connection without answering.")),
    );
  });
}
