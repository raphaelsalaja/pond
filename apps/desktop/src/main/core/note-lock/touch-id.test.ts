import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { app } from "electron";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";
import { z } from "zod";
import { invalidatePaths, libraryRoot, resolvePaths } from "../../paths";
import {
  changeLockPassword,
  createLibraryLock,
  readLockFile,
} from "./library-key";
import type { ScryptParams } from "./library-key";
import { openNote, sealNote } from "./note-envelope";
import {
  adoptLibraryKey,
  currentLibraryKey,
  lockNotesNow,
  unlockWithPassword,
} from "./session";
import { createTouchId, HelperExit } from "./touch-id";
import type { HelperRun, TouchIdPort } from "./touch-id";

const HandleSchema = z.object({ handle: z.string() });
const FAST: ScryptParams = { N: 2 ** 14, r: 8, p: 1 };
const PASSWORD = "harbor lantern 1973";

/**
 * Stands in for `pond-note-lock` and this Mac's Secure Enclave: `seal` keeps
 * the key where only `open` can reach it and hands back an opaque record.
 */
class FakeMac {
  touchId = true;
  /** What the next Touch ID sheet answers. */
  answer: "finger" | "cancel" | "fingerprints-changed" | "unavailable" =
    "finger";
  enclave = new Map<string, string>();
  secrets = new Map<string, string>();
  calls: Array<Array<string>> = [];
  sealed = 0;

  port(platform: NodeJS.Platform = "darwin"): TouchIdPort {
    return {
      platform,
      helperAvailable: () => true,
      runHelper: (args, input) => Promise.resolve(this.run(args, input)),
      getSecret: (account) =>
        Promise.resolve(this.secrets.get(account) ?? null),
      setSecret: (account, value) => {
        this.secrets.set(account, value);
        return Promise.resolve();
      },
      deleteSecret: (account) => {
        this.secrets.delete(account);
        return Promise.resolve();
      },
    };
  }

  private run(args: Array<string>, input: string): HelperRun {
    this.calls.push(args);
    const [command, keyId] = args;
    if (command === "available") {
      return {
        code: this.touchId ? HelperExit.ok : HelperExit.unavailable,
        stdout: "",
      };
    }
    if (!this.touchId || this.answer === "unavailable") {
      return { code: HelperExit.unavailable, stdout: "" };
    }
    if (this.answer === "cancel")
      return { code: HelperExit.cancelled, stdout: "" };
    if (command === "seal") {
      this.sealed += 1;
      const handle = `enclave-${this.sealed}`;
      this.enclave.set(handle, `${keyId}:${input}`);
      return { code: HelperExit.ok, stdout: JSON.stringify({ handle }) };
    }
    if (command === "open") {
      if (this.answer === "fingerprints-changed") {
        return { code: HelperExit.invalidated, stdout: "" };
      }
      const { handle } = HandleSchema.parse(JSON.parse(input));
      const [boundTo, key] = (this.enclave.get(handle) ?? ":").split(":");
      if (boundTo !== keyId || !key)
        return { code: HelperExit.invalidated, stdout: "" };
      return { code: HelperExit.ok, stdout: `${key}\n` };
    }
    return { code: 64, stdout: "" };
  }
}

function filesUnder(dir: string): Array<string> {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

describe("Touch ID for locked Notes", () => {
  let directory = "";
  let keyId = "";
  let mac = new FakeMac();
  let touchId = createTouchId(mac.port());

  beforeAll(async () => {
    directory = mkdtempSync(join(tmpdir(), "pond-touch-id-"));
    app.setPath("userData", join(directory, "app-data"));
    invalidatePaths();
    resolvePaths(join(directory, "Files.pond"));
    const key = await createLibraryLock(libraryRoot(), PASSWORD, FAST);
    keyId = key.id;
    await adoptLibraryKey(key);
  }, 30_000);

  beforeEach(async () => {
    mac = new FakeMac();
    touchId = createTouchId(mac.port());
    if (!currentLibraryKey()) await unlockWithPassword(PASSWORD);
  });

  afterEach(() => {
    lockNotesNow();
  });

  afterAll(() => {
    invalidatePaths();
    rmSync(directory, { recursive: true, force: true });
  });

  it("shows no Touch ID on Windows or Linux and never runs the helper there", async () => {
    for (const platform of ["win32", "linux"] as const) {
      const other = new FakeMac();
      const elsewhere = createTouchId(other.port(platform));
      expect(await elsewhere.status()).toBe("unavailable");
      expect(await elsewhere.turnOn()).toMatchObject({ ok: false });
      expect(await elsewhere.unlock()).toMatchObject({ ok: false });
      expect(other.calls).toEqual([]);
      expect(other.secrets.size).toBe(0);
    }
  });

  it("shows no Touch ID on a Mac without it", async () => {
    mac.touchId = false;
    expect(await touchId.status()).toBe("unavailable");
  });

  it("turns on only from an open session, then unlocks with a finger to the same key", async () => {
    const note = sealNote(currentLibraryKey()!, "note-1", "Dear diary");
    lockNotesNow();
    expect(await touchId.turnOn()).toMatchObject({ ok: false });
    expect(mac.calls).toEqual([]);

    await unlockWithPassword(PASSWORD);
    expect(await touchId.status()).toBe("off");
    expect(await touchId.turnOn()).toEqual({ ok: true });
    expect(mac.calls.at(-1)?.slice(0, 2)).toEqual(["seal", keyId]);
    expect(await touchId.status()).toBe("on");
    expect([...mac.secrets.keys()]).toEqual([`note-lock-touch-id:${keyId}`]);

    lockNotesNow();
    expect(currentLibraryKey()).toBeNull();
    expect(await touchId.unlock()).toEqual({ ok: true });
    expect(mac.calls.at(-1)?.slice(0, 2)).toEqual(["open", keyId]);
    const key = currentLibraryKey();
    expect(key?.id).toBe(keyId);
    expect(openNote(key!, "note-1", note)).toBe("Dear diary");
  });

  it("keeps the record out of the Library, so a copy on another Mac still needs the password", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    const stored = [...mac.secrets.values()].join("");
    for (const path of filesUnder(libraryRoot())) {
      expect(readFileSync(path, "utf8")).not.toContain(stored);
    }
    expect((await readLockFile(libraryRoot()))?.slots).toHaveLength(1);

    lockNotesNow();
    const anotherMac = createTouchId(new FakeMac().port());
    expect(await anotherMac.status()).toBe("off");
    expect(await anotherMac.unlock()).toMatchObject({
      ok: false,
      error: expect.stringContaining("Lock Password"),
    });
    expect(currentLibraryKey()).toBeNull();
  });

  it("stays locked and keeps Touch ID when the sheet is closed", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    lockNotesNow();
    mac.answer = "cancel";
    expect(await touchId.unlock()).toEqual({
      ok: false,
      error: "",
      cancelled: true,
    });
    expect(currentLibraryKey()).toBeNull();
    expect(await touchId.status()).toBe("on");
  });

  it("falls back to the password and keeps Touch ID when it isn't available right now", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    lockNotesNow();
    mac.answer = "unavailable";
    expect(await touchId.unlock()).toMatchObject({
      ok: false,
      error: expect.stringContaining("Lock Password"),
    });
    expect(currentLibraryKey()).toBeNull();
    mac.answer = "finger";
    expect(await touchId.status()).toBe("on");
  });

  it("forgets Touch ID when this Mac's fingerprints change", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    lockNotesNow();
    mac.answer = "fingerprints-changed";
    expect(await touchId.unlock()).toMatchObject({
      ok: false,
      error: expect.stringContaining("Touch ID changed"),
    });
    expect(currentLibraryKey()).toBeNull();
    expect(mac.secrets.size).toBe(0);
    mac.answer = "finger";
    expect(await touchId.status()).toBe("off");
  });

  it("forgets Touch ID when the Lock Password changes, without asking for a finger", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    lockNotesNow();
    const next = "tidewater compass 2024";
    await changeLockPassword(libraryRoot(), PASSWORD, next, FAST);
    try {
      expect(await touchId.status()).toBe("off");
      const before = mac.calls.length;
      expect(await touchId.unlock()).toMatchObject({
        ok: false,
        error: expect.stringContaining("Lock Password changed"),
      });
      expect(
        mac.calls.slice(before).some(([command]) => command === "open"),
      ).toBe(false);
      expect(mac.secrets.size).toBe(0);
      expect(currentLibraryKey()).toBeNull();
    } finally {
      await changeLockPassword(libraryRoot(), next, PASSWORD, FAST);
    }
  });

  it("turns off, and the password still opens locked Notes", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    expect(await touchId.turnOff()).toEqual({ ok: true });
    expect(mac.secrets.size).toBe(0);
    expect(await touchId.status()).toBe("off");
    lockNotesNow();
    expect(await touchId.unlock()).toMatchObject({ ok: false });
    await unlockWithPassword(PASSWORD);
    expect(currentLibraryKey()?.id).toBe(keyId);
  });

  it("shows one Touch ID sheet for two quick clicks", async () => {
    expect(await touchId.turnOn()).toEqual({ ok: true });
    lockNotesNow();
    const before = mac.calls.length;
    const [first, second] = await Promise.all([
      touchId.unlock(),
      touchId.unlock(),
    ]);
    expect(first).toEqual({ ok: true });
    expect(second).toEqual({ ok: true });
    expect(
      mac.calls.slice(before).filter(([command]) => command === "open"),
    ).toHaveLength(1);
  });
});
