import { z } from "zod";

/** The bucket format this package reads and writes. A newer format is refused, not guessed at. */
export const FORMAT_VERSION = 1;

/** Every key this package writes sits under this folder inside the bucket's prefix. */
const FORMAT_ROOT = "v1";

/** Files are cut into chunks this size before they're encrypted and uploaded. */
export const CHUNK_BYTES = 4 * 1024 * 1024;

/** Files this size or smaller travel inside their log entry instead of as chunks. */
export const INLINE_BYTES = 8 * 1024;

/**
 * `library.json` is stored in the clear, so anyone who can write to the bucket could ask for a
 * key that takes gigabytes to derive. Settings past these limits are refused before scrypt runs.
 * scrypt needs 128 × N × r bytes; the limit is 256 MiB, which fits an iPhone.
 */
const KDF_LIMITS = {
  minCost: 2 ** 10,
  maxCost: 2 ** 20,
  maxBlockSize: 16,
  maxParallelization: 4,
  maxMemoryBytes: 256 * 1024 * 1024,
};

export const KdfParamsSchema = z
  .object({
    algorithm: z.literal("scrypt"),
    /** Base64. */
    salt: z.string(),
    /** scrypt's N, a power of two. */
    cost: z
      .number()
      .int()
      .min(KDF_LIMITS.minCost)
      .max(KDF_LIMITS.maxCost)
      .refine((cost) => (cost & (cost - 1)) === 0, "N must be a power of two."),
    /** scrypt's r. */
    blockSize: z.number().int().positive().max(KDF_LIMITS.maxBlockSize),
    /** scrypt's p. */
    parallelization: z
      .number()
      .int()
      .positive()
      .max(KDF_LIMITS.maxParallelization),
  })
  .refine(
    (params) =>
      128 * params.cost * params.blockSize <= KDF_LIMITS.maxMemoryBytes,
    "scrypt would need more memory than Pond allows.",
  );
export type KdfParams = z.infer<typeof KdfParamsSchema>;

export const WrappedKeySchema = z.object({
  /** `password` unlocks with the sync password, `recovery` with the recovery code shown once at setup. */
  kind: z.enum(["password", "recovery"]),
  kdf: KdfParamsSchema,
  /** Base64 of a sealed box holding the 32-byte Library key. */
  sealed: z.string(),
});
export type WrappedKey = z.infer<typeof WrappedKeySchema>;

/** `v1/library.json`, the only object stored in the clear. It holds no names and no content. */
export const LibraryManifestSchema = z.object({
  format: z.number().int(),
  libraryId: z.string(),
  createdAt: z.string(),
  keys: z.array(WrappedKeySchema).min(1),
});
export type LibraryManifest = z.infer<typeof LibraryManifestSchema>;

export const VersionSchema = z.object({
  device: z.string(),
  counter: z.number().int().positive(),
});
export type Version = z.infer<typeof VersionSchema>;

const TagRenameSchema = z.object({
  id: z.string().min(1),
  from: z.string().min(1),
  to: z.string().min(1),
});
export type TagRename = z.infer<typeof TagRenameSchema>;

/** One state of one file: its content, or that it was deleted. */
export const EntrySchema = z.object({
  /** Relative to the Library root, `/`-separated, NFC. */
  path: z.string(),
  version: VersionSchema,
  /** The versions this one replaced. Empty for a file seen for the first time. */
  basedOn: z.array(VersionSchema),
  deleted: z.boolean(),
  size: z.number().int().nonnegative(),
  mtimeMs: z.number(),
  /** Hex SHA-256 of the whole file. Empty when deleted. */
  sha256: z.string(),
  /** Chunk ids in order. Empty when deleted or inline. */
  chunks: z.array(z.string()),
  /** Base64 of the whole file, for files of `INLINE_BYTES` or less. */
  inline: z.string().optional(),
  /** Name changes for existing IDs in this version of tags.json. */
  tagRenames: z.array(TagRenameSchema).optional(),
  /** The catalog ID and spelling at assignment, or null for an unrecognized tag. */
  tagRefs: z
    .array(
      z.object({ id: z.string().min(1), name: z.string().min(1) }).nullable(),
    )
    .optional(),
});
export type Entry = z.infer<typeof EntrySchema>;

/** `v1/devices/<device>/log/<seq>`: what one device changed in one sync. */
export const BatchSchema = z.object({
  device: z.string(),
  deviceName: z.string(),
  seq: z.number().int().positive(),
  /** Hex SHA-256 of the sealed `log/<seq - 1>`, or empty for the first batch. */
  prev: z.string(),
  createdAt: z.string(),
  entries: z.array(EntrySchema),
});
export type Batch = z.infer<typeof BatchSchema>;

/** `v1/devices/<device>/head`: the last batch a device committed. Readers never read past it. */
export const HeadSchema = z.object({
  seq: z.number().int().nonnegative(),
  /** Hex SHA-256 of the sealed `log/<seq>`, or empty when `seq` is 0. With `prev` it chains every batch to the head. */
  last: z.string(),
  /** The seq `snapshot` covers, or 0 when there's none. */
  snapshotSeq: z.number().int().nonnegative(),
  deviceName: z.string(),
});
export type Head = z.infer<typeof HeadSchema>;

/** `v1/devices/<device>/snapshot`: the device's entries that were still current at `seq`. */
export const SnapshotSchema = z.object({
  device: z.string(),
  seq: z.number().int().positive(),
  /** Hex SHA-256 of the sealed `log/<seq>`, so reading on from the snapshot continues the chain. */
  last: z.string(),
  entries: z.array(EntrySchema),
});
export type Snapshot = z.infer<typeof SnapshotSchema>;

export function versionId(version: Version): string {
  return `${version.device}:${version.counter}`;
}

export const remoteKeys = {
  manifest: `${FORMAT_ROOT}/library.json`,
  devices: `${FORMAT_ROOT}/devices/`,
  head: (device: string) => `${FORMAT_ROOT}/devices/${device}/head`,
  batch: (device: string, seq: number) =>
    `${FORMAT_ROOT}/devices/${device}/log/${String(seq).padStart(10, "0")}`,
  snapshot: (device: string) => `${FORMAT_ROOT}/devices/${device}/snapshot`,
  chunk: (id: string) => `${FORMAT_ROOT}/objects/${id.slice(0, 2)}/${id}`,
};
