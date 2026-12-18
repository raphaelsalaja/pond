# Pond Library Sync, format 1

This is how a Pond Library is stored in a bucket. Any client that follows it, such as the desktop app, the iOS app or Pond Sync, can read and write the same Library. `test-vectors/v1.json` holds fixed inputs and outputs to check an implementation against. `test-vectors/bucket-v1/` is a small synced Library, object by object, with the password and recovery code in `expected.json`. A new device reading it must end up with the files listed there, which covers a merge, a conflict, a deletion, chunked files and a snapshot.

The bucket can't read file names, Save titles or content. It can still see:

- how many objects there are, when they change, and the random device ids;
- object sizes, and so roughly how large each file is, since a file's chunks are 4 MiB each except its last;
- which chunks repeat, because equal chunks in one Library share an id.

## Keys

| Key | Holds | Written by |
|---|---|---|
| `<prefix>/v1/library.json` | Format, Library id, locked Library key. Plain JSON. | The first device, and on password change |
| `<prefix>/v1/devices/<device>/head` | Sealed `Head` | That device only |
| `<prefix>/v1/devices/<device>/log/<seq>` | Sealed `Batch`. `seq` is zero-padded to 10 digits. | That device only |
| `<prefix>/v1/devices/<device>/snapshot` | Sealed `Snapshot` | That device only |
| `<prefix>/v1/objects/<id[0..2]>/<id>` | Sealed chunk | Any device |

`<prefix>` defaults to `pond-sync`. `<device>` is 32 random hex characters, made once per device per Library.

Each device writes only under its own `devices/<device>/`, and chunks are named by their content, so two devices never write different bytes to one key. That's why any S3-compatible store works, with no locks or conditional writes.

## Cryptography

Only primitives that Node's `crypto` and Apple's CryptoKit both have, plus scrypt.

- **Library key:** 32 random bytes, made once per Library.
- **Subkeys:** HKDF-SHA256 with the Library key as input, an empty salt, 32-byte output and info `pond-sync/v1 <purpose>`:
  - `chunk-seal` seals chunks.
  - `chunk-id` names chunks.
  - `log-seal` seals heads, batches and snapshots.
- **Seal:** AES-256-GCM with a random 12-byte nonce. The box is `nonce || ciphertext || tag`, with a 16-byte tag. The additional authenticated data is the UTF-8 object key *without* `<prefix>/`, such as `v1/devices/<device>/head`. A box moved to another key won't open.
- **Chunk id:** lowercase hex of HMAC-SHA256(`chunk-id`, plaintext chunk). The same chunk gets the same id within a Library and unrelated ids across Libraries. After opening a chunk, check its id again.
- **Locked Library key:** `library.json` has one entry per way in:
  - `password`, the sync password, as NFC UTF-8.
  - `recovery`, the recovery code: uppercased, with spaces and dashes removed, `O` read as `0`, and `I` or `L` read as `1`.

  Each entry has its own scrypt settings (RFC 7914, 32-byte output, a base64 salt, `cost` N, `blockSize` r, `parallelization` p). Its `sealed` field is base64 of Seal(scrypt output, Library key, `pond-sync/v1 library-key`). New Libraries use N = 2^17, r = 8 and p = 1, which takes 128 MiB. Pond uses scrypt rather than Argon2id because Electron's BoringSSL has no Argon2.

  `library.json` isn't sealed, so anyone who can write to the bucket could change these settings. Refuse an entry before running scrypt unless N is a power of two from 2^10 to 2^20, r is at most 16, p is at most 4, and 128 × N × r is at most 256 MiB.

  Changing the password rewraps the same Library key. A device that's already connected keeps working, and an old copy of `library.json`, such as one a versioned bucket kept, still opens with the old password. To lock out an old password for good, delete the bucket's old versions of `library.json`.

## Records

All records are UTF-8 JSON. The zod schemas in `src/protocol.ts` are the source of truth.

```
Version  { device, counter }                      counter starts at 1 and only grows, per device
Entry    { path, version, basedOn: Version[], deleted, size, mtimeMs, sha256, chunks: string[], inline?, tagRenames?: TagRename[], tagRefs?: (TagRef | null)[] }
TagRef   { id, name }
TagRename { id, from, to }
Batch    { device, deviceName, seq, prev, createdAt, entries: Entry[] }
Head     { seq, last, snapshotSeq, deviceName }
Snapshot { device, seq, last, entries: Entry[] }
```

- `prev` is the hex SHA-256 of the sealed box at `log/<seq - 1>`, or empty at seq 1. `last`, in a head or snapshot, is the hex SHA-256 of the sealed box at `log/<seq>`, or empty when `seq` is 0. Together they chain every batch to the head, so an old box put back at a log key is refused.

- `path` is relative to the Library root, `/`-separated and NFC. A reader skips any entry whose path is empty, has an empty segment, has a segment starting with `.` (which also covers `..`), or contains `\` or NUL.
- A reader also skips any entry whose `version.device` isn't the device whose log it came from.
- Files of 8 KiB or less carry their bytes in `inline` (base64) and have no chunks. Larger files are cut into 4 MiB chunks.
- `sha256` is the hex SHA-256 of the whole file, and is empty for a deletion.
- `basedOn` lists the versions the writer's copy came from: empty for a new file, and several when the writer had already settled a conflict.
- Only `tags.json` entries carry `tagRenames`. Compare the local catalog with the versions in `basedOn`. Record the old and new names of each tag whose ID stayed the same. Skip ambiguous names and names that changed owners. These optional records travel inside the sealed log and snapshots. Older entries without them still use format 1.
- A Save entry may carry `tagRefs` in the same order as its `tags` array. Record the ID and catalog spelling of each known tag. Use `null` for unknown tags and omit the field if none are known. The Library files keep their existing format.
- Tag names match after NFC normalization, trimming whitespace and lowercasing. A catalog may hold case variants such as `Motion` and `motion`: several tags whose names match this way. A variant matches only its exact spelling after NFC and trimming, so a Save's `MOTION` gets `null` there. A catalog with two tags of the same exact spelling, or a duplicate or empty ID, is ambiguous.

Both desktop and iPhone look up these references whenever they write Save metadata, including a title change. Use the catalog the device saw when editing the Save. If the batch includes `tags.json`, use that version regardless of entry order. A deleted or ambiguous catalog supplies no references. Never use an incoming rename the writer hasn't seen to interpret an old name.

## Writing

When a tracked file matches a known version byte for byte, check that the two edits also have the same parents before skipping the upload. For a Save, check for different known tag IDs at the same position. Reusing a name can make two different assignments look identical on disk.

1. Upload any chunk the bucket doesn't have yet.
2. Write `log/<seq>`, where `seq` is the last committed seq + 1, with `prev` set to the hash of your last batch.
3. Write `head` with that `seq` and `last` set to the new batch's hash. **The batch counts from this moment.** A batch past `head` is ignored and may be overwritten.
4. Every so often, write `snapshot`: this device's entries that are still current at `head.seq`. Then write `head` again with `snapshotSeq` set to that seq.

Before every scan for local changes, read your own `head`. If it's past what you recorded locally, a write landed whose reply was lost, or the app quit after committing, so read those batches as your own first. Never write a `seq` that `head` already covers: other devices may have read it, and won't read it again.

A device id belongs to one computer. When a device's local state turns up on another computer, as after Migration Assistant, that computer starts as a new device.

A scan that would delete nearly every file is held, not sent: it's what a moved, emptied or unmounted Library folder looks like. Pond holds a scan that deletes at least 20 files and at least 90% of the files it tracks, and a Library folder it can't read is an error, never an empty Library. A file the Library no longer includes, such as after narrowing which folders sync, isn't deleted on other devices; it stops syncing.

## Reading

- List `v1/devices/` (delimiter `/`) to find devices.
- For each device, read `head`, then read `log/<cursor + 1>` through `log/<head.seq>`. Each batch's `prev` must equal the hash of the batch before it, which you keep per device, and the last batch must hash to `head.last`. Refuse the device's new batches otherwise.
- A reader starting from zero with `snapshotSeq > 0` may read `snapshot` first and continue from `snapshotSeq + 1`.
- A snapshot holds only a device's current entries, so a reader that started from one may be missing the versions two conflicting edits were built on, and would merge them differently from devices that read the whole log. When a path has more than one head and its ancestry names a version you have no entry for, from a device whose log you started at its snapshot, read that device's `log/1` through `log/<snapshotSeq>` before settling the path. Format 1 never deletes a log, so this history is always there.

## Current versions and conflicts

For each path, keep its **heads**: the versions no other known version was built on, following `basedOn` back through the chain. Entries can arrive in any order, so check the heads again whenever an entry arrives.

To get a path's content from its heads:

1. If every head is a deletion, the file is deleted.
2. Otherwise drop the deletions. An edit beats a delete.
3. If all remaining heads have the same `sha256`, use that content, except for Save metadata with tag references. Resolve those references first, even for a single head. Identical files can refer to different tags.
4. Otherwise, sort them newest first: by `mtimeMs`, then the higher `device`, then the higher `counter`. The first is the winner. `mtimeMs` comes from each device's clock, so a device whose clock runs fast wins more often.
5. For paths ending in `.json` where every version parses, fold the versions oldest first with a three-way merge, using as base the nearest version both sides were built on (null when none is known):
   - Objects merge key by key.
   - Arrays whose items are all objects with unique string `id`s merge by `id`. Our order comes first, then the new ids from their side.
   - For `tags.json` and Save metadata, apply the tag rules below.
   - An edit beats a delete.
   - Any other value both sides changed takes the newer side.

   If the result equals one version, use that version's bytes. Otherwise write `JSON.stringify(result, null, 2) + "\n"`.
6. For other files, the winner's content is used. For Markdown and plain text, each losing content is also written beside it as `<name> (conflict from <deviceName>).<ext>`, where `<deviceName>` comes from that device's `head`. If that name is already taken by different content, ` 2`, ` 3` and so on are added. Other losing content, such as an image, is kept only in the log: a copy beside it would be a stray file inside a Save.

On a case-insensitive disk, two paths that differ only in case are one file. When one of them is deleted and the other is current, as after a rename that only changed case, rename the file on disk instead of deleting it. When both are current, leave the file alone; that path waits.

Every device reaches the same result from the same entries, so a settled conflict needs no new entry. The next edit lists every head in `basedOn`, and the heads become one again.

### Save tags

Resolve the catalog in `tags.json` first. When two devices rename the same ID, compare the recorded renames since their shared catalog version by modification time, then device ID and counter. A later edit to a star or description does not decide the name. Keep the normal catalog merge if the choice would duplicate a name or add case variants.

For the top-level `tags` in `items/<id>.info/info.json` and `trash/<id>.info/info.json`:

1. For each version, including shared versions, look up each recorded ID in the resolved catalog. If the catalog name has changed since the writer recorded it, use the current name. Otherwise keep the spelling on the Save. Leave unknown references alone. Skip the substitution if the list lengths disagree or it would leave fewer distinct names, whether compared as below or by exact spelling. A Save can already hold case variants.
2. If the edited lists differ, find all shared versions that no other shared version replaced. Ignore deletions. If several remain, merge their tag lists first. Include catalog history when recovering skipped versions for a Save conflict.
3. When an edit lacks references, use recorded renames to match the old and new names of a shared tag. Prefer the shared version's recorded ID. Without one, require a unique source ID and no different current owner of the shared name. Keep names separate when they occur together in one list. Fall back to comparing names when the history is ambiguous.
4. Keep additions from either list. Drop a shared tag if either side removed it. With no shared list, keep both sides' additions. Compare names after NFC normalization, trimming whitespace and lowercasing. Where one of the three lists holds case variants of a name, compare that name by its exact spelling instead. Keep the older list's order and append new names in the newer list's order. Keep spelling changes from either side. If both changed a spelling, use the newer one. See `test-vectors/save-tags.json`.

When the catalog changes, revisit Saves with conflicting versions and Saves that reference an ID whose name changed, even if the Save itself has no new version.

## Requests

A device without Pond's capture pipeline, such as the iPhone app, asks a computer to make a Save. It writes the request into the Library itself, as ordinary synced files:

```text
requests/<id>/request.json
requests/<id>/<file>        one per file, for a files request
```

`<id>` is 32 random hex characters. `request.json` is one of:

```json
{ "kind": "link", "url": "https://…", "createdAt": "<ISO 8601>", "deviceName": "iPhone" }
{ "kind": "files", "files": ["IMG_0001.heic"], "createdAt": "<ISO 8601>", "deviceName": "iPhone" }
```

- The requesting device commits the files before `request.json`, or in the same batch, so a complete request never names a file that hasn't arrived.
- After each sync, a computer reads every request. A Library kept in a folder that syncs on its own, such as iCloud Drive, has no sync step: there the computer reads requests when it opens the Library and when its watcher sees `requests/` change. A link goes through the capture pipeline, as from the browser extension. Files are imported as from a drop, with `createdAt` as the save time. Then the computer deletes the request folder, and the deletion syncs back.
- A request whose Save fails stays for the next sync. One that can't be read, or that names a file outside its folder, is deleted.
- Two computers may take the same request. A link capture finds the Save the other made. Files are imported with the source id `iphone:<id>`, so an import finds the other computer's Save once it has synced; two computers importing in the same minute can still make two.
- File names are plain names: no `/`, `\`, NUL, `..`, or leading `.`.

## Pairing

A computer with sync on can hand the Library to a phone as one link, shown as a QR code, so the phone needs no typing:

```text
pond://pair?c=<base64url JSON, no padding>
```

The JSON is `{ "v": 1, "endpoint", "region", "bucket", "accessKeyId", "secretAccessKey", "libraryId", "libraryKey" }`, with `libraryKey` as standard base64 of the 32-byte Library key. `test-vectors/pairing-v1.txt` is a link for `bucket-v1`.

- The link opens the Library on its own, the same as the password and the bucket keys together. A computer makes it only when asked, shows it only on screen and never stores or logs it.
- The receiving device checks it before saving anything: `library.json` must exist and name the same `libraryId`, and the key must open a device `head`. A link that fails either check is out of date.
- An unknown `v` is refused, so a later version can change the contents.
