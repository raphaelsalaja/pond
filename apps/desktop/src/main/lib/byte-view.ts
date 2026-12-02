import { isSharedArrayBuffer } from "node:util/types";

/**
 * A Buffer over the same memory as `bytes`, so media passes between steps without a
 * copy. Bytes backed by a SharedArrayBuffer are copied, since they can't cross processes.
 */
export function bufferView(bytes: Uint8Array): Buffer<ArrayBuffer> {
  const { buffer } = bytes;
  if (isSharedArrayBuffer(buffer)) return Buffer.from(bytes);
  return Buffer.from(buffer, bytes.byteOffset, bytes.byteLength);
}
