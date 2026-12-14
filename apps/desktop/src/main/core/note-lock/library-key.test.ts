import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DEFAULT_SCRYPT,
  LOCK_FILE,
  LockFileError,
  LockPasswordError,
  changeLockPassword,
  createLibraryLock,
  readLockFile,
  unlockLibrary,
} from "./library-key";
import type { ScryptParams } from "./library-key";
import { openNote, sealNote } from "./note-envelope";

/** The lowest cost a lock file may carry, so most tests stay fast. */
const FAST: ScryptParams = { N: 2 ** 14, r: 8, p: 1 };

let parent: string;
let root: string;

beforeEach(async () => {
  parent = await mkdtemp(join(tmpdir(), "pond-note-lock-"));
  root = join(parent, "Journal.pond");
  await mkdir(root);
});

afterEach(async () => {
  await rm(parent, { recursive: true, force: true });
});

const StoredLockSchema = z.looseObject({
  version: z.number(),
  keyId: z.string(),
  slots: z.array(
    z.looseObject({
      kind: z.string(),
      wrappedKey: z.string(),
      kdf: z.looseObject({ N: z.number() }).optional(),
    }),
  ),
});

type StoredLock = z.infer<typeof StoredLockSchema>;

async function lockJson(): Promise<StoredLock> {
  return StoredLockSchema.parse(
    JSON.parse(await readFile(join(root, LOCK_FILE), "utf8")),
  );
}

describe("createLibraryLock", () => {
  it("writes a versioned lock file with no key or password in plaintext", async () => {
    const key = await createLibraryLock(root, "harbor lantern", FAST);
    const text = await readFile(join(root, LOCK_FILE), "utf8");

    expect(await lockJson()).toMatchObject({
      version: 1,
      keyId: key.id,
      slots: [{ kind: "password", kdf: { name: "scrypt", ...FAST } }],
    });
    expect(text).not.toContain("harbor lantern");
    expect(text).not.toContain(key.material().toString("base64url"));
    expect(text).not.toContain(key.material().toString("base64"));
    key.close();
  });

  it("uses strong scrypt settings by default", async () => {
    const key = await createLibraryLock(root, "harbor lantern");
    key.close();

    expect(await lockJson()).toMatchObject({
      slots: [{ kdf: { N: 131_072, r: 8, p: 1 } }],
    });
    expect(DEFAULT_SCRYPT).toEqual({ N: 131_072, r: 8, p: 1 });
  });

  it("refuses to replace a Library's existing lock", async () => {
    (await createLibraryLock(root, "first", FAST)).close();
    const before = await readFile(join(root, LOCK_FILE), "utf8");

    await expect(createLibraryLock(root, "second", FAST)).rejects.toThrow(
      LockFileError,
    );
    expect(await readFile(join(root, LOCK_FILE), "utf8")).toBe(before);
  });

  it("refuses scrypt settings it would not read back", async () => {
    await expect(
      createLibraryLock(root, "harbor lantern", { N: 2 ** 19, r: 8, p: 1 }),
    ).rejects.toThrow(RangeError);
    expect(await readLockFile(root)).toBeNull();
  });

  it("refuses an empty password", async () => {
    await expect(createLibraryLock(root, "", FAST)).rejects.toThrow(RangeError);
    expect(await readLockFile(root)).toBeNull();
  });
});

describe("unlockLibrary", () => {
  it("returns the same key the Library was locked with", async () => {
    const created = await createLibraryLock(root, "harbor lantern", FAST);
    const unlocked = await unlockLibrary(root, "harbor lantern");

    expect(unlocked.id).toBe(created.id);
    expect(unlocked.material().equals(created.material())).toBe(true);
    created.close();
    unlocked.close();
  });

  it("rejects a wrong password", async () => {
    (await createLibraryLock(root, "harbor lantern", FAST)).close();

    await expect(unlockLibrary(root, "harbor lanterns")).rejects.toThrow(
      LockPasswordError,
    );
  });

  it("accepts the same password typed in a different Unicode form", async () => {
    (await createLibraryLock(root, "café terrace", FAST)).close();

    const key = await unlockLibrary(root, "café terrace");
    expect(key.closed).toBe(false);
    key.close();
  });

  it("unlocks a Library copied to another folder", async () => {
    const created = await createLibraryLock(root, "harbor lantern", FAST);
    const sealed = sealNote(created, "note-1", "Ferry at 7:40.");
    created.close();
    const copy = join(parent, "Elsewhere", "Journal.pond");
    await cp(root, copy, { recursive: true });

    const key = await unlockLibrary(copy, "harbor lantern");
    expect(openNote(key, "note-1", sealed)).toBe("Ferry at 7:40.");
    key.close();
  });

  it("rejects a lock file whose wrapped key was changed", async () => {
    (await createLibraryLock(root, "harbor lantern", FAST)).close();
    const lock = await lockJson();
    lock.slots = lock.slots.map((slot) => ({
      ...slot,
      wrappedKey:
        (slot.wrappedKey.startsWith("A") ? "B" : "A") +
        slot.wrappedKey.slice(1),
    }));
    await writeFile(join(root, LOCK_FILE), JSON.stringify(lock));

    await expect(unlockLibrary(root, "harbor lantern")).rejects.toThrow(
      LockPasswordError,
    );
  });

  it("rejects a lock file moved onto another key id", async () => {
    (await createLibraryLock(root, "harbor lantern", FAST)).close();
    const lock = await lockJson();
    lock.keyId = "AAAAAAAAAAAAAAAAAAAAAA";
    await writeFile(join(root, LOCK_FILE), JSON.stringify(lock));

    await expect(unlockLibrary(root, "harbor lantern")).rejects.toThrow(
      LockPasswordError,
    );
  });

  it("explains a Library with no lock, a damaged lock and a newer lock", async () => {
    await expect(unlockLibrary(root, "x")).rejects.toThrow(
      "This Library has no Lock Password yet.",
    );

    await writeFile(join(root, LOCK_FILE), "{not json");
    await expect(unlockLibrary(root, "x")).rejects.toThrow(
      "This Library's lock file is damaged.",
    );

    await writeFile(
      join(root, LOCK_FILE),
      JSON.stringify({ version: 2, keyId: "abc", slots: [] }),
    );
    await expect(unlockLibrary(root, "x")).rejects.toThrow(
      "This Library's locked Notes need a newer version of Pond.",
    );
  });

  it.each([
    ["N past the memory bound", { N: 2 ** 19, r: 8, p: 1 }],
    ["r past the memory bound", { N: 2 ** 17, r: 32, p: 1 }],
    ["too many passes", { N: 2 ** 14, r: 8, p: 5 }],
    ["an absurd N", { N: 2 ** 30, r: 8, p: 1 }],
    ["N under the floor", { N: 2 ** 10, r: 8, p: 1 }],
    ["N not a power of two", { N: 3 * 2 ** 14, r: 8, p: 1 }],
    ["N too large for r", { N: 2 ** 16, r: 1, p: 1 }],
  ])(
    "refuses a lock file with %s as damaged when reading it, before any key is derived",
    async (_, kdf) => {
      (await createLibraryLock(root, "harbor lantern", FAST)).close();
      const lock = await lockJson();
      lock.slots = lock.slots.map((slot) => ({
        ...slot,
        kdf: { ...slot.kdf, ...kdf },
      }));
      await writeFile(join(root, LOCK_FILE), JSON.stringify(lock));

      await expect(readLockFile(root)).rejects.toThrow(
        "This Library's lock file is damaged.",
      );
      await expect(unlockLibrary(root, "harbor lantern")).rejects.toThrow(
        "This Library's lock file is damaged.",
      );
    },
  );

  it("reads the largest cost a lock file may carry", async () => {
    (await createLibraryLock(root, "harbor lantern", FAST)).close();
    const lock = await lockJson();
    lock.slots = lock.slots.map((slot) => ({
      ...slot,
      kdf: { ...slot.kdf, N: 2 ** 18, r: 8, p: 4 },
    }));
    await writeFile(join(root, LOCK_FILE), JSON.stringify(lock));

    expect(await readLockFile(root)).toMatchObject({
      slots: [{ kdf: { N: 2 ** 18, r: 8, p: 4 } }],
    });
  });
});

describe("changeLockPassword", () => {
  it("rewraps the same key so locked Notes still open", async () => {
    const created = await createLibraryLock(root, "old password", FAST);
    const sealed = sealNote(created, "note-1", "Ferry at 7:40.");
    created.close();
    const before = await lockJson();

    await changeLockPassword(root, "old password", "new password", FAST);

    const after = await lockJson();
    expect(after.keyId).toBe(before.keyId);
    expect(after.slots).not.toEqual(before.slots);
    await expect(unlockLibrary(root, "old password")).rejects.toThrow(
      LockPasswordError,
    );
    const key = await unlockLibrary(root, "new password");
    expect(openNote(key, "note-1", sealed)).toBe("Ferry at 7:40.");
    key.close();
  });

  it("leaves the lock file alone when the current password is wrong", async () => {
    (await createLibraryLock(root, "old password", FAST)).close();
    const before = await readFile(join(root, LOCK_FILE), "utf8");

    await expect(
      changeLockPassword(root, "guess", "new password", FAST),
    ).rejects.toThrow(LockPasswordError);
    expect(await readFile(join(root, LOCK_FILE), "utf8")).toBe(before);
  });

  it("keeps slots and fields a newer Pond added", async () => {
    (await createLibraryLock(root, "old password", FAST)).close();
    const lock = await lockJson();
    const recovery = { kind: "recovery-key", wrappedKey: "abc" };
    lock.slots = [...lock.slots, recovery];
    lock.note = "kept";
    await writeFile(join(root, LOCK_FILE), JSON.stringify(lock));

    await changeLockPassword(root, "old password", "new password", FAST);

    const after = await lockJson();
    expect(after.note).toBe("kept");
    expect(after.slots).toContainEqual(recovery);
    expect(after.slots).toHaveLength(2);
  });
});

describe("LibraryKey", () => {
  it("wipes its bytes when closed", async () => {
    const key = await createLibraryLock(root, "harbor lantern", FAST);
    const bytes = key.material();
    key.close();

    expect(key.closed).toBe(true);
    expect(bytes.every((byte) => byte === 0)).toBe(true);
    expect(() => key.material()).toThrow("This Library Lock Key was closed.");
  });
});
