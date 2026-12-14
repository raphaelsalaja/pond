# Locked Notes

A locked Note is encrypted at rest. Its body never sits on disk as plaintext. This folder holds the key format and the envelope a locked body is stored in (#1240). Locking and unlocking Notes (#1241) and Touch ID (#1242) build on it. The product case and threat model are in #1224.

## Keys

```text
Lock Password ──scrypt──▶ password key ──wraps──▶ Library Lock Key ──wraps──▶ Note content key ──encrypts──▶ Note body
                                                  (one per Library)           (one per Note)
Touch ID (macOS) ──Secure Enclave──────────────────▶ Library Lock Key
```

- **Library Lock Key:** 32 random bytes, made the first time a Library locks a Note. Every locked Note in the Library depends on it.
- **Lock Password:** the root secret. scrypt turns it into a password key that wraps the Library Lock Key. The password is never stored.
- **Note content key:** 32 random bytes per Note, wrapped by the Library Lock Key. A Note keeps its content key across edits, so its earlier versions still open.
- **Touch ID (#1242):** a copy of the Library Lock Key on one Mac, wrapped by a Secure Enclave key that only opens after a Touch ID match. It's kept in Pond's app data under the key's `keyId`, never in the Library, so a copied Library carries no biometric material. The password is always the fallback. See [Touch ID](#touch-id).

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

A locked Note's body is one JSON envelope, `note.locked.json` in the Note's folder, in place of `note.md`. It seals the whole file, frontmatter and heading included. The Save lists it with kind `locked_note`, which is how Pond, a scan and a sync tell a Note is locked.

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

Each envelope carries its own wrapped content key, so a Note version is a byte-for-byte copy of an earlier envelope and needs no format of its own. A locked Note's versions sit in its `versions` folder as `<time>Z.locked.json`, beside the `<time>Z.md` a plain Note keeps.

An envelope whose `keyId` isn't the open Library's key came from another Library. Opening it reports that instead of a generic failure. Moving a locked Note between Libraries has to rewrap its content key with both Libraries unlocked, or be refused.

## What stays visible

By design, and as #1224 lists: the title, tags, folder, timestamps, the fact that a Note is locked, the body's approximate length, and that the Library has locked Notes.

## Locking a Note

**Lock Note** seals the Note's file and every version it has, then removes `note.md`. It also clears what was made from the text: the Save's description (which `info.json`, search and relations read), its text vector, suggested tags, the cover drawn from the text and its cached thumbnails, and the text earlier edits left in the change log. The cover is drawn again from the title alone. **Remove Lock** reverses it: a plain `note.md` and Markdown versions again.

Both need an open unlock session. The main process holds the Library Lock Key in memory for one Library (`session.ts`). The Lock Password opens it, and Touch ID releases the same key and hands it to `adoptLibraryKey`. The session closes on **Lock Now**, when the computer sleeps or its screen locks, after 10 minutes of no input, and when Pond opens another Library. Closing it zeroes the key.

While the session is open, the editor reads and writes a locked Note through the usual Note calls, and every write is sealed before it reaches disk. While it's closed, those calls refuse.

A lock that stops part way, after a crash or with a plain file another app holds open, reports a failure. Pond finishes it the next time it starts: it deletes any plain file left in a locked Note's folder and clears the text from the row, `info.json` and the change log. Any write to a locked Note drops text fields, so a tag suggester or embedder that read the Note before the lock can't put its words back. A cover render that started before the lock is thrown away.

| Reader                                     | A locked Note                                          |
| ------------------------------------------ | ------------------------------------------------------ |
| Search, relations, Library retrieval       | Sees only the title: the description stays empty.      |
| Embeddings                                 | Built from the title, like any Save with no text.      |
| Memory openings of Saves                   | Left out, even the title.                              |
| Agents and MCP (`saves.readNote` and kin)  | Refused, even while the session is open.               |
| Export, Pond package, Copy to Library, Merge Library | Left out. An all-locked selection is refused. |
| Share Pages and Share Links                | Left out, title and cover too.                         |
| Excerpts made before locking              | Kept and readable, as **Locked**: the Note is never opened to find them. Agents, search and memory skip them, and no new Excerpt can be made. |
| Extract and Append blocks                  | Refused as source and as target.                       |
| Note images and files                      | A Note that has them can't be locked, and a locked Note takes none. |

## Touch ID

Touch ID is macOS only. Windows and Linux use the Lock Password and show no Touch ID controls.

The `pond-note-lock` helper (`apps/desktop/note-lock/main.swift`) does the Mac side:

1. **Turn on**, from an open session: the helper asks for a finger once, then makes a P-256 Secure Enclave key with the access control `privateKeyUsage` and `biometryCurrentSet`. It wraps the Library Lock Key to that key: ECDH with a one-time key, HKDF-SHA256 bound to the `keyId`, then AES-256-GCM with the `keyId` as associated data. Pond keeps the record (the Enclave key's wrapped blob, the one-time public key, the sealed key and the Touch ID domain state) in its secret store (`keychain.ts`) under `note-lock-touch-id:<keyId>`, with a digest of the lock file's password slots.
2. **Unlock**: the helper asks for a finger, uses the Enclave key to unwrap the Library Lock Key and hands it to Pond, which opens the session with `adoptLibraryKey`.
3. **Turn off** deletes the record. The password still works.

The record is dropped, and the password asked for, when:

- the password slots changed, since the password was changed on this Mac or another;
- fingerprints were added or removed, since `biometryCurrentSet` keys stop opening and the domain state no longer matches;
- the Enclave key no longer opens the record.

Closing the Touch ID sheet, or Touch ID being out of reach (a closed lid, too many tries), leaves the record and the password field as they are.

What it protects: the record is useless without this Mac's Secure Enclave and a finger enrolled on it. A copied Library, a copied app data folder, or the record moved to another Mac can't release the key. What it doesn't: anything already running as the signed-in user can ask the helper for the sheet and wait for a finger, the same way it could wait for the password to be typed. Touch ID is a convenience on top of the password, not a stronger secret.

## Not in this format

- Copies made before a Note was locked: backups, synced copies, snapshots, Excerpts and the database's free pages.
- Note-owned images and files.
- Touch ID's record. It belongs to one Mac and lives outside the Library.
- A recovery key.

## Code

| File                | Holds                                                                |
| ------------------- | -------------------------------------------------------------------- |
| `cipher.ts`         | AES-256-GCM seal and open, and the associated data.                  |
| `library-key.ts`    | The lock file: create, unlock, change password. `LibraryKey`.        |
| `note-envelope.ts`  | Seal, open, parse and write a locked Note envelope.                  |
| `touch-id.ts`       | Touch ID on macOS: turn on, turn off, unlock, through `pond-note-lock`. |

`test/fixtures/note-lock/Locked.pond` is a Library locked with version 1 at the default scrypt cost (password `harbor lantern 1973`). The tests open it on every platform CI runs on, so any later format must still read it.
