import { z } from "zod";
import { KEYCHAIN_LIBRARY_SYNC_PREFIX } from "../../../shared/constants";

const BucketSchema = z.object({
  kind: z.literal("bucket").optional(),
  /** Empty for Amazon S3; the provider's S3 address otherwise, such as Cloudflare R2's. */
  endpoint: z.string().trim(),
  region: z.string().trim().min(1),
  bucket: z.string().trim().min(1),
  accessKeyId: z.string().trim().min(1),
  secretAccessKey: z.string().trim().min(1),
});

/** A Library in the signed-in Pond Sync account. The account's token is kept apart, in `pond-account.ts`. */
const PondLibrarySchema = z.object({
  kind: z.literal("pond"),
  library: z.string().min(1),
});

const LibrarySyncConfigSchema = z.object({
  /** Where the Library syncs. Named `bucket` because a bucket was the only choice at first. */
  bucket: z.union([PondLibrarySchema, BucketSchema]),
  /** The Library folder this config was made for. A copy of the Library elsewhere doesn't sync. */
  root: z.string().min(1),
  /** The unlocked Library key, base64. The keychain encrypts it at rest. */
  libraryKey: z.string().min(1),
  paused: z.boolean().default(false),
});

export type LibrarySyncConfig = z.infer<typeof LibrarySyncConfigSchema>;

export interface SecretStore {
  getSecret(account: string): Promise<string | null>;
  setSecret(account: string, plain: string): Promise<void>;
  deleteSecret(account: string): Promise<void>;
}

const account = (libraryId: string) =>
  `${KEYCHAIN_LIBRARY_SYNC_PREFIX}:${libraryId}`;

/** Keeps each Library's sync settings in the keychain, never in the Library, which is what gets synced. */
export function createSyncConfigStore(secrets: SecretStore) {
  async function read(libraryId: string): Promise<LibrarySyncConfig | null> {
    const raw = await secrets.getSecret(account(libraryId));
    if (!raw) return null;
    try {
      const parsed = LibrarySyncConfigSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function write(
    libraryId: string,
    config: LibrarySyncConfig,
  ): Promise<void> {
    await secrets.setSecret(account(libraryId), JSON.stringify(config));
  }

  async function forget(libraryId: string): Promise<void> {
    await secrets.deleteSecret(account(libraryId));
  }

  return { read, write, forget };
}
