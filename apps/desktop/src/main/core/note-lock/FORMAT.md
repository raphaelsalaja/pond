# Locked Notes

A locked Note is encrypted at rest. Its body never sits on disk as plaintext. This folder holds the key format and the envelope a locked body is stored in (#1240). Locking and unlocking Notes (#1241) and Touch ID (#1242) build on it. The product case and threat model are in #1224.

## Keys

```text
Lock Password ──scrypt──▶ password key ──wraps──▶ Library Lock Key ──wraps──▶ Note content key ──encrypts──▶ Note body
                                                  (one per Library)           (one per Note)
Touch ID (macOS) ──Keychain──────────────────────▶ Library Lock Key
```

- **Library Lock Key:** 32 random bytes, made the first time a Library locks a Note. Every locked Note in the Library depends on it.
- **Lock Password:** the root secret. scrypt turns it into a password key that wraps the Library Lock Key. The password is never stored.
- **Note content key:** 32 random bytes per Note, wrapped by the Library Lock Key. A Note keeps its content key across edits, so its earlier versions still open.
- **Touch ID (#1242):** a device-local Keychain copy of the Library Lock Key, gated by biometric access control and found by the key's `keyId`. It isn't stored in the Library, so a copied Library carries no biometric material. The password is always the fallback.

Changing the password rewraps the Library Lock Key and nothing else. Locked Notes aren't rewritten.

A forgotten password can't be recovered. There's no backdoor. A recovery key, if one is ever added, would be another slot in the lock file (see below).

## Algorithms

| Use              | Algorithm   | Parameters                                                                 |
| ---------------- | ----------- | -------------------------------------------------------------------------- |
| Password to key  | scrypt      | N = 2^17, r = 8, p = 1 (128 MiB), 16-byte random salt, 32-byte output      |
| Every wrap       | AES-256-GCM | 96-bit random nonce per seal, 128-bit tag appended to the ciphertext       |
| Password text    | UTF-8       | Normalized to NFC first, so macOS and Windows or Linux derive the same key |

Both come from Node's `crypto`, which works the same in Node and in Electron's BoringSSL. Argon2id would be the first choice, but Electron has no built-in Argon2 and a native module isn't worth it here. The scrypt settings are stored in the lock file, so a later Pond can raise them on the next password change without breaking older Libraries. A lock file can come from any device or folder the Library syncs through, so its cost is bounded as a whole: N a power of two from 2^14, 128·N·r at most 256 MiB (twice the default), and p at most 4. That's about eight times the default's work at worst. A file outside the bounds is refused as damaged before any key is derived, and Pond never writes one.

Binary values are unpadded base64url.

## Associated data

Every AES-GCM seal is bound to what it is and where it belongs. Moving a sealed value to another Note, another Library or another role fails authentication.

| Sealed value     | Associated data (UTF-8)                       |
| ---------------- | --------------------------------------------- |
| Library key wrap | `pond-lock/1/library-key/<keyId>`             |
| Content key wrap | `pond-lock/1/content-key/<keyId>/<noteId>`    |
| Note body        | `pond-lock/1/note/<keyId>/<noteId>`           |

`1` is the format version. `keyId` is the Library Lock Key's id, and `noteId` is the Note's Save id.

## Lock file, version 1

`lock.json` sits at the Library root, beside `metadata.json`. It exists only once the Library has locked a Note, so its presence shows that the Library has locked Notes.

```json
{
  "version": 1,
  "keyId": "3_EUGxsZ2mhvLHi8-oENtA",
  "slots": [
    {
      "kind": "password",
      "kdf": { "name": "scrypt", "N": 131072, "r": 8, "p": 1, "salt": "tRNwzjFsfJwEpHQv24dyOw" },
      "nonce": "JyLkg4uJszzcRXNJ",
      "wrappedKey": "f5VU_ThC1kpjsmmP30ekzUMITmGhQr0n6K9hz76MUNNCNcFFik3uG7EDjI9GilCC"
    }
  ]
}
```

| Field     | Meaning                                                                                       |
| --------- | --------------------------------------------------------------------------------------------- |
| `version` | Format version. A Pond that sees a higher one says it needs a newer Pond and changes nothing. |
| `keyId`   | 16 random bytes naming the Library Lock Key. It never changes, even when the password does.   |
| `slots`   | Ways to unwrap the Library Lock Key. Version 1 writes one `password` slot.                    |

Each slot wraps the same Library Lock Key. Slots of a kind this Pond doesn't know, and unknown top-level fields, are kept as they are when the password changes. The file is written to a temporary file and renamed into place, so a crash leaves the old lock or the new one, never half of either.

## Locked Note envelope, version 1

A locked Note's body is one JSON envelope. #1241 decides its file name inside the Note's folder and replaces `note.md` with it.

```json
{
  "version": 1,
  "keyId": "3_EUGxsZ2mhvLHi8-oENtA",
  "contentKey": { "nonce": "kyGHm5cPLu5wn_Mk", "wrapped": "5-DlwJlEIaxhXD-lbUvFXf1_NIwnNf5NhOlYuoNETp9GrOzpg-1gtn3nsHnYNtah" },
  "body": { "nonce": "tovdgEb3nWrcJmcp", "ciphertext": "9ayn2D7F…" }
}
```

| Field        | Meaning                                                                        |
| ------------ | ------------------------------------------------------------------------------ |
| `version`    | Format version, as in the lock file.                                           |
| `keyId`      | The Library Lock Key that wraps this Note's content key.                       |
| `contentKey` | The Note's content key, wrapped by the Library Lock Key.                       |
| `body`       | The Markdown body, encrypted with the content key. Its length isn't hidden.    |

Each envelope carries its own wrapped content key, so a Note version is a byte-for-byte copy of an earlier envelope and needs no format of its own.

An envelope whose `keyId` isn't the open Library's key came from another Library. Opening it reports that instead of a generic failure. Moving a locked Note between Libraries has to rewrap its content key with both Libraries unlocked, or be refused.

## What stays visible

By design, and as #1224 lists: the title, tags, folder, timestamps, the fact that a Note is locked, the body's approximate length, and that the Library has locked Notes.

## Not in this format

- Locking and unlocking a Note, and keeping its text out of `info.json`, the index, embeddings, memory, covers, exports, the API and MCP (#1241).
- How long an unlock lasts, and wiping keys when it ends. `LibraryKey.close()` zeroes the key's bytes, as far as JavaScript allows.
- Touch ID's Keychain item and its access control (#1242).
- Note-owned images and files.

## Code

| File                | Holds                                                                |
| ------------------- | -------------------------------------------------------------------- |
| `cipher.ts`         | AES-256-GCM seal and open, and the associated data.                  |
| `library-key.ts`    | The lock file: create, unlock, change password. `LibraryKey`.        |
| `note-envelope.ts`  | Seal, open, parse and write a locked Note envelope.                  |

`test/fixtures/note-lock/Locked.pond` is a Library locked with version 1 at the default scrypt cost (password `harbor lantern 1973`). The tests open it on every platform CI runs on, so any later format must still read it.
