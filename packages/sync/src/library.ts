import type { LibraryKeys } from "./crypto";
import {
  DEFAULT_KDF,
  deriveLibraryKeys,
  newKdfParams,
  newLibraryKey,
  newRecoveryCode,
  unwrapLibraryKey,
  WrongSecretError,
  wrapLibraryKey,
} from "./crypto";
import type { KdfParams, LibraryManifest } from "./protocol";
import { FORMAT_VERSION, LibraryManifestSchema, remoteKeys } from "./protocol";
import type { RemoteStore } from "./remote";

/** Thrown when the bucket already holds a synced Library, so setup should join it instead. */
export class LibraryExistsError extends Error {
  constructor() {
    super("This bucket already holds a synced Library.");
    this.name = "LibraryExistsError";
  }
}

/** Thrown when the bucket holds a format this version of Pond can't read. */
export class UnsupportedFormatError extends Error {
  constructor(format: number) {
    super(
      `This Library was synced in format ${format}. Update Pond to open it.`,
    );
    this.name = "UnsupportedFormatError";
  }
}

export async function readManifest(
  remote: RemoteStore,
): Promise<LibraryManifest | null> {
  const body = await remote.get(remoteKeys.manifest);
  if (!body) return null;
  const manifest = LibraryManifestSchema.parse(
    JSON.parse(Buffer.from(body).toString("utf8")),
  );
  if (manifest.format > FORMAT_VERSION) {
    throw new UnsupportedFormatError(manifest.format);
  }
  return manifest;
}

export interface CreatedLibrary {
  keys: LibraryKeys;
  manifest: LibraryManifest;
  /** Shown once. It opens the Library when the password is lost. */
  recoveryCode: string;
}

/** Starts a synced Library in an empty bucket. */
export async function createRemoteLibrary(
  remote: RemoteStore,
  libraryId: string,
  password: string,
  kdf: Omit<KdfParams, "algorithm" | "salt"> = DEFAULT_KDF,
): Promise<CreatedLibrary> {
  if (await remote.exists(remoteKeys.manifest)) throw new LibraryExistsError();
  const libraryKey = newLibraryKey();
  const recoveryCode = newRecoveryCode();
  const manifest: LibraryManifest = {
    format: FORMAT_VERSION,
    libraryId,
    createdAt: new Date().toISOString(),
    keys: [
      await wrapLibraryKey(libraryKey, "password", password, newKdfParams(kdf)),
      await wrapLibraryKey(
        libraryKey,
        "recovery",
        recoveryCode,
        newKdfParams(kdf),
      ),
    ],
  };
  await remote.put(
    remoteKeys.manifest,
    new Uint8Array(Buffer.from(JSON.stringify(manifest, null, 2), "utf8")),
  );
  return { keys: deriveLibraryKeys(libraryKey), manifest, recoveryCode };
}

/** Opens a synced Library with its password, or with its recovery code. Throws `WrongSecretError`. */
export async function openRemoteLibrary(
  remote: RemoteStore,
  secret: string,
  kind: "password" | "recovery" = "password",
): Promise<{ keys: LibraryKeys; manifest: LibraryManifest }> {
  const manifest = await readManifest(remote);
  if (!manifest) throw new Error("This bucket holds no synced Library.");
  const wrapped = manifest.keys.find((key) => key.kind === kind);
  if (!wrapped) throw new WrongSecretError();
  const libraryKey = await unwrapLibraryKey(wrapped, secret);
  return { keys: deriveLibraryKeys(libraryKey), manifest };
}

/** Replaces the password. The recovery code and every synced file stay as they are. */
export async function changePassword(
  remote: RemoteStore,
  keys: LibraryKeys,
  password: string,
  kdf: Omit<KdfParams, "algorithm" | "salt"> = DEFAULT_KDF,
): Promise<void> {
  const manifest = await readManifest(remote);
  if (!manifest) throw new Error("This bucket holds no synced Library.");
  const next: LibraryManifest = {
    ...manifest,
    keys: [
      await wrapLibraryKey(
        keys.libraryKey,
        "password",
        password,
        newKdfParams(kdf),
      ),
      ...manifest.keys.filter((key) => key.kind !== "password"),
    ],
  };
  await remote.put(
    remoteKeys.manifest,
    new Uint8Array(Buffer.from(JSON.stringify(next, null, 2), "utf8")),
  );
}
