# Pond for iPhone

A SwiftUI app that opens a Library synced through a bucket or kept in iCloud Drive, with no computer on and no Pond account. It reads the same format the desktop app writes; [`packages/sync/PROTOCOL.md`](../../packages/sync/PROTOCOL.md) describes it.

- `PondSync/` is a Swift package with no UI: the format, scrypt, AES-GCM, an S3 client, the log reader and writer, a reader and writer for a Library folder, and a SQLite index of every Save.
- `Pond/` is the app: scan the code a computer shows, or enter the bucket and sync password, then browse, search and open Saves, and save links, photos and videos.
- `Share/` is the share extension, so Safari, Photos and other apps can send to Pond.
- `Widget/` is the Home Screen widget of recent Saves.
- `Shared/` holds what they use together: the Keychain item, the folder bookmark, the outbox and the widget's list.
- `project.yml` describes the Xcode project for [XcodeGen](https://github.com/yonaskolb/XcodeGen). The `.xcodeproj` is generated, so it isn't committed.

## Build

```bash
brew install xcodegen
```

```bash
cd apps/ios && xcodegen generate && open Pond.xcodeproj
```

Run the `Pond` scheme on a simulator or a device. `project.yml` signs with Pond's team; to build with your own, change `DEVELOPMENT_TEAM` there. The first device build has to run from Xcode, whose Signing screen registers the `group.so.pond.ios` app group; `xcodebuild` alone can't. Bucket keys and the unlocked Library key stay in this device's Keychain, never in iCloud Keychain. The app and the share extension share them through the `group.so.pond.ios` app group, so a device build needs that group on the signing team.

## Opening a Library

The desktop app hides everything about iPhone until this app is out. Start it with `POND_IPHONE=1` to show Add iPhone and Move to iCloud Drive in Settings → Sync.

On the computer, Settings → Sync → Add iPhone shows a QR code holding a `pond://pair` link (PROTOCOL.md "Pairing"). The app's Scan Code reads it with VisionKit. Where the camera isn't available, as in the simulator, the Camera app works too: it offers Open in Pond, which hands the link to the app. Enter Bucket Details Instead keeps the form for anyone who'd rather type.

### From iCloud Drive

A Library kept in iCloud Drive needs no bucket and no password. On the computer, Settings → Sync → Move to iCloud Drive moves it into iCloud Drive's `Pond` folder. On the phone, Open From iCloud Drive picks the `.pond` folder, and the app keeps a security-scoped bookmark to it in the app group (`Shared/FolderLink.swift`).

`FolderSource` reads the folder in place, with `NSFileCoordinator` so it never reads a file iCloud is still writing. Each refresh lists `organization.json`, every `items/<id>.info/info.json` and `enrichment.json` and every request, and reads only the files whose size or modified time changed. iCloud keeps files it hasn't downloaded as `.<name>.icloud` placeholders, so the app asks for them and reads them on a later refresh. Images and videos download only when shown, the same as with a bucket.

Edits and requests are written straight into the folder. The computer's Library watcher sees a new request in `requests/` and makes the Save, the same as after a bucket sync.

## Saving from iPhone

The phone has no capture pipeline, so it doesn't make Saves itself. It writes a request into the Library, `requests/<id>/`, and the next computer with sync on makes the Save the way the browser extension or a file drop would, then deletes the request. PROTOCOL.md "Requests" describes the folder. Until then the app lists the request under Waiting for Your Computer.

The share extension writes as its own device, with its own SQLite file in the app group, so it never shares a log with the app. When it can't reach the bucket, it leaves the item in the app group's outbox, and the app sends it on its next refresh.

## Widget, Shortcuts and offline

The widget can't read the Library, so after each refresh the app leaves the 8 newest Saves and small JPEG copies of their images in the app group's `Widget/` folder, and reloads the widget when they change. Tapping a Save opens `pond://save/<id>`.

Save Link and Search Pond are App Intents, so they show up in Shortcuts and Siri with no setup. Save Link adds to the outbox, the same as the share sheet.

Keep Favorites on This iPhone, in Settings, downloads every favorite's files and keeps them when the 2 GB cache is trimmed.

## Try it without a cloud bucket

The desktop proof scenario turns on sync into a local S3-style bucket. `POND_PROOF_BUCKET_DUMP` writes that bucket to a folder, and `scripts/local-bucket.mjs` serves the folder to the simulator:

```bash
cd apps/desktop && POND_IPHONE=1 POND_PROOF_BUCKET_DUMP=/tmp/pond-bucket npx electron scripts/capture-proof.cjs --scenario=$PWD/scripts/proof-scenarios/library-sync.cjs --out=/tmp/pond-proof --theme=light
```

```bash
node apps/ios/scripts/local-bucket.mjs /tmp/pond-bucket 9100
```

Set `POND_PROOF_PAIRING_LINK=/tmp/pond-link.txt` too and the scenario writes the code's link there, with the bucket at a fixed port when `POND_PROOF_BUCKET_PORT=9100`. Open it in the simulator as the Camera app would:

```bash
xcrun simctl openurl booted "$(cat /tmp/pond-link.txt)"
```

Or connect by hand: Enter Bucket Details Instead, endpoint `http://127.0.0.1:9100`, bucket `pond`, any keys, then the sync password `correct horse battery`. The local bucket doesn't check signatures, so use it only on your own machine.

## Test

```bash
swift test --package-path apps/ios/PondSync
```

The tests read `packages/sync/test-vectors/`: `v1.json` for the crypto and merge vectors, and `bucket-v1/`, a Library the TypeScript engine synced. Swift has to settle every path in it the way a new desktop device does. After a deliberate format change, write both again with `POND_SYNC_WRITE_VECTORS=1 pnpm --filter @pond/sync test`.

`phone-v1/` goes the other way: what the Swift writer adds to `bucket-v1`, which the TypeScript engine must sync into a computer's Library. Write it again with `POND_SYNC_WRITE_VECTORS=1 swift test --package-path apps/ios/PondSync --filter writesThePhoneFixture`.

The app's own tests run with `xcodebuild test -project apps/ios/Pond.xcodeproj -scheme Pond -destination 'platform=iOS Simulator,name=iPhone 18 Pro'` after `xcodegen generate`.

`POND_SCRYPT_TIMING=1 swift test -c release --filter scryptAtTheRealSettings` times the password key at the settings new Libraries use.
