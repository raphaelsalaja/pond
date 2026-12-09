import { z } from "zod";
import { KEYCHAIN_REMOTE_SERVER } from "../../shared/constants";

const StoredServerSchema = z.object({
  address: z.string().min(1),
  token: z.string().min(1),
});

export type StoredServer = z.infer<typeof StoredServerSchema>;

interface SecretStore {
  getSecret(account: string): Promise<string | null>;
  setSecret(account: string, plain: string): Promise<void>;
  deleteSecret(account: string): Promise<void>;
}

/**
 * Remembers one server. The address sits beside the token in the same encrypted keychain entry,
 * so prefs, which belong to a Library and can be synced, never hold either.
 */
export function createServerStore(secrets: SecretStore) {
  async function read(): Promise<StoredServer | null> {
    const raw = await secrets.getSecret(KEYCHAIN_REMOTE_SERVER);
    if (!raw) return null;
    try {
      const parsed = StoredServerSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  async function write(server: StoredServer): Promise<void> {
    await secrets.setSecret(KEYCHAIN_REMOTE_SERVER, JSON.stringify(server));
  }

  async function forget(): Promise<void> {
    await secrets.deleteSecret(KEYCHAIN_REMOTE_SERVER);
  }

  return { read, write, forget };
}

export type ServerStore = ReturnType<typeof createServerStore>;
