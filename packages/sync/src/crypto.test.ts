import { describe, expect, it } from "vitest";
import {
  chunkId,
  DEFAULT_KDF,
  deriveLibraryKeys,
  deriveWrappingKey,
  newKdfParams,
  newLibraryKey,
  newRecoveryCode,
  open,
  seal,
  unwrapLibraryKey,
  WrongSecretError,
  wrapLibraryKey,
} from "./crypto";
import {
  createRemoteLibrary,
  openRemoteLibrary,
  changePassword,
} from "./library";
import { remoteKeys } from "./protocol";
import { createMemoryRemote } from "./remote";

const FAST_KDF = { cost: 1024, blockSize: 8, parallelization: 1 };
const bytes = (text: string) => new Uint8Array(Buffer.from(text, "utf8"));

describe("seal and open", () => {
  it("round-trips and binds the box to its context", () => {
    const key = newLibraryKey();
    const box = seal(key, bytes("hello"), "v1/objects/ab/abc");
    expect(Buffer.from(open(key, box, "v1/objects/ab/abc")).toString()).toBe(
      "hello",
    );
    expect(() => open(key, box, "v1/objects/ab/other")).toThrow(
      WrongSecretError,
    );
    expect(() => open(newLibraryKey(), box, "v1/objects/ab/abc")).toThrow(
      WrongSecretError,
    );
  });

  it("rejects a changed box", () => {
    const key = newLibraryKey();
    const box = seal(key, bytes("hello"), "context");
    box[14] = (box[14] ?? 0) ^ 1;
    expect(() => open(key, box, "context")).toThrow(WrongSecretError);
  });
});

describe("chunk ids", () => {
  it("match within a Library and differ across Libraries", () => {
    const a = deriveLibraryKeys(newLibraryKey());
    const b = deriveLibraryKeys(newLibraryKey());
    expect(chunkId(a, bytes("same"))).toBe(chunkId(a, bytes("same")));
    expect(chunkId(a, bytes("same"))).not.toBe(chunkId(b, bytes("same")));
  });
});

describe("Library key", () => {
  it("keeps the default password strength at 128 MiB of scrypt", () => {
    expect(DEFAULT_KDF).toEqual({
      cost: 2 ** 17,
      blockSize: 8,
      parallelization: 1,
    });
  });

  it("opens with the password and refuses another", async () => {
    const key = newLibraryKey();
    const wrapped = await wrapLibraryKey(
      key,
      "password",
      "correct horse",
      newKdfParams(FAST_KDF),
    );
    expect(await unwrapLibraryKey(wrapped, "correct horse")).toEqual(key);
    await expect(unwrapLibraryKey(wrapped, "wrong horse")).rejects.toThrow(
      WrongSecretError,
    );
  });

  it("matches the same password typed in either Unicode form", async () => {
    const key = newLibraryKey();
    const wrapped = await wrapLibraryKey(
      key,
      "password",
      "café",
      newKdfParams(FAST_KDF),
    );
    expect(await unwrapLibraryKey(wrapped, "café")).toEqual(key);
  });

  it("reads a recovery code however it's typed", async () => {
    const code = newRecoveryCode();
    expect(code).toMatch(/^[0-9A-Z]{4}(?:-[0-9A-Z]{4}){7}$/);
    const key = newLibraryKey();
    const wrapped = await wrapLibraryKey(
      key,
      "recovery",
      code,
      newKdfParams(FAST_KDF),
    );
    const typed = code.toLowerCase().replaceAll("-", " ").replaceAll("0", "o");
    expect(await unwrapLibraryKey(wrapped, typed)).toEqual(key);
  });
});

describe("remote Library", () => {
  it("opens with the password or the recovery code, and keeps working after a password change", async () => {
    const remote = createMemoryRemote();
    const created = await createRemoteLibrary(
      remote,
      "library-1",
      "first",
      FAST_KDF,
    );
    const opened = await openRemoteLibrary(remote, "first");
    expect(opened.keys.libraryKey).toEqual(created.keys.libraryKey);
    await expect(openRemoteLibrary(remote, "second")).rejects.toThrow(
      WrongSecretError,
    );

    await changePassword(remote, created.keys, "second", FAST_KDF);
    await expect(openRemoteLibrary(remote, "first")).rejects.toThrow(
      WrongSecretError,
    );
    expect((await openRemoteLibrary(remote, "second")).keys.libraryKey).toEqual(
      created.keys.libraryKey,
    );
    expect(
      (await openRemoteLibrary(remote, created.recoveryCode, "recovery")).keys
        .libraryKey,
    ).toEqual(created.keys.libraryKey);
  });

  it("refuses scrypt settings that would take too much memory or aren't scrypt's", async () => {
    const params = newKdfParams(FAST_KDF);
    for (const settings of [
      { cost: 2 ** 30 },
      { cost: 1000 },
      { blockSize: 1024 },
      { parallelization: 64 },
      { cost: 2 ** 20, blockSize: 16 },
    ]) {
      await expect(
        deriveWrappingKey("secret", { ...params, ...settings }),
      ).rejects.toThrow();
    }

    const remote = createMemoryRemote();
    await createRemoteLibrary(remote, "library-1", "first", FAST_KDF);
    const stored = remote.objects.get(remoteKeys.manifest);
    const manifest = JSON.parse(Buffer.from(stored ?? []).toString("utf8"));
    manifest.keys[0].kdf.cost = 2 ** 30;
    remote.objects.set(
      remoteKeys.manifest,
      new Uint8Array(Buffer.from(JSON.stringify(manifest))),
    );
    await expect(openRemoteLibrary(remote, "first")).rejects.toThrow();
  });

  it("refuses to start a second Library in the same bucket", async () => {
    const remote = createMemoryRemote();
    await createRemoteLibrary(remote, "library-1", "first", FAST_KDF);
    await expect(
      createRemoteLibrary(remote, "library-2", "first", FAST_KDF),
    ).rejects.toThrow("already holds");
  });
});
