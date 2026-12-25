import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createFrameReader,
  encodeFrame,
  encodeReplyFrame,
  MAX_NATIVE_MSG,
  MAX_NATIVE_REPLY,
  tryDecodeFrame,
} from "./frame";

describe("native frame", () => {
  it("round-trips JSON", () => {
    const encoded = encodeFrame({ ok: true, data: { app: "pond" } });
    expect(tryDecodeFrame(encoded)).toEqual({
      status: "ok",
      value: { ok: true, data: { app: "pond" } },
    });
  });

  it("asks for more bytes until the payload is complete", () => {
    const encoded = encodeFrame({ type: "hello" });
    expect(tryDecodeFrame(encoded.subarray(0, 2))).toEqual({
      status: "need-more",
    });
    expect(tryDecodeFrame(encoded.subarray(0, 4))).toEqual({
      status: "need-more",
    });
    expect(tryDecodeFrame(encoded)).toMatchObject({ status: "ok" });
  });

  it("rejects a zero-length payload", () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(0, 0);
    expect(tryDecodeFrame(header)).toEqual({
      status: "invalid",
      error: "invalid",
    });
  });

  it("rejects a payload larger than MAX_NATIVE_MSG", () => {
    const header = Buffer.alloc(4);
    header.writeUInt32LE(MAX_NATIVE_MSG + 1, 0);
    expect(tryDecodeFrame(header)).toEqual({
      status: "invalid",
      error: "invalid",
    });
  });

  it("keeps replies the browser can accept unchanged", () => {
    const reply = { ok: true as const, data: { app: "pond" } };
    expect(encodeReplyFrame(reply)).toEqual(encodeFrame(reply));
  });

  it("replaces a reply over the browser limit with a too_large error", () => {
    const frame = encodeReplyFrame({
      ok: true,
      data: { blob: "x".repeat(2 * 1024 * 1024) },
    });
    expect(frame.length - 4).toBeLessThanOrEqual(MAX_NATIVE_REPLY);
    expect(tryDecodeFrame(frame)).toEqual({
      status: "ok",
      value: { ok: false, error: "too_large" },
    });
  });
});

function readInPieces(bytes: Buffer, size: number) {
  const read = createFrameReader();
  const answers = [];
  for (let at = 0; at < bytes.length; at += size) {
    answers.push(read(bytes.subarray(at, at + size)));
  }
  return answers;
}

describe("reading a frame in pieces", () => {
  afterEach(() => vi.restoreAllMocks());

  it.each([1, 3, 4, 5, 4096])("decodes pieces of %i bytes", (size) => {
    const message = { ok: true, data: { text: "é".repeat(50) } } as const;
    const answers = readInPieces(encodeFrame(message), size);
    expect(answers.pop()).toEqual({ status: "ok", value: message });
    expect(answers.every(({ status }) => status === "need-more")).toBe(true);
  });

  it("joins the pieces of a large message once", () => {
    const bytes = encodeFrame({
      ok: true,
      data: { image: "x".repeat(2_000_000) },
    });
    const join = vi.spyOn(Buffer, "concat");
    expect(readInPieces(bytes, 8192).pop()).toMatchObject({ status: "ok" });
    /** Once for the header and once for the whole message. */
    expect(join).toHaveBeenCalledTimes(2);
  });

  it("refuses a bad size as soon as the header is here", () => {
    const header = Buffer.alloc(5);
    header.writeUInt32LE(MAX_NATIVE_MSG + 1, 0);
    expect(readInPieces(header, 1).map(({ status }) => status)).toEqual([
      "need-more",
      "need-more",
      "need-more",
      "invalid",
      "invalid",
    ]);
  });
});
