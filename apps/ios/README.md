# Pond for iPhone

A SwiftUI app that opens a Library synced through a bucket, with no computer on and no Pond account. It reads the same format the desktop app writes; [`packages/sync/PROTOCOL.md`](../../packages/sync/PROTOCOL.md) describes it.

- `PondSync/` is a Swift package with no UI: the format, scrypt, AES-GCM, an S3 client, the log reader and writer, and a SQLite index of every Save.
- `Pond/` is the app: connect to a bucket, unlock with the sync password or recovery code, then browse, search and open Saves, and save links, photos and videos.
- `Share/` is the share extension, so Safari, Photos and other apps can send to Pond.
- `Shared/` holds what both use: the Keychain item and the outbox.
- `project.yml` describes the Xcode project for [XcodeGen](https://github.com/yonaskolb/XcodeGen). The `.xcodeproj` is generated, so it isn't committed.

## Build

```bash
brew install xcodegen
```

```bash
cd apps/ios && xcodegen generate && open Pond.xcodeproj
```

Run the `Pond` scheme on a simulator or a device. `project.yml` signs with Pond's team; to build with your own, change `DEVELOPMENT_TEAM` there. The first device build has to run from Xcode, whose Signing screen registers the `group.so.pond.ios` app group; `xcodebuild` alone can't. Bucket keys and the unlocked Library key stay in this device's Keychain, never in iCloud Keychain. The app and the share extension share them through the `group.so.pond.ios` app group, so a device build needs that group on the signing team.

## Saving from iPhone

The phone has no capture pipeline, so it doesn't make Saves itself. It writes a request into the Library, `requests/<id>/`, and the next computer with sync on makes the Save the way the browser extension or a file drop would, then deletes the request. PROTOCOL.md "Requests" describes the folder. Until then the app lists the request under Waiting for Your Computer.

The share extension writes as its own device, with its own SQLite file in the app group, so it never shares a log with the app. When it can't reach the bucket, it leaves the item in the app group's outbox, and the app sends it on its next refresh.

## Try it without a cloud bucket

The desktop proof scenario turns on sync into a local S3-style bucket. `POND_PROOF_BUCKET_DUMP` writes that bucket to a folder, and `scripts/local-bucket.mjs` serves the folder to the simulator:

```bash
cd apps/desktop && POND_PROOF_BUCKET_DUMP=/tmp/pond-bucket npx electron scripts/capture-proof.cjs --scenario=$PWD/scripts/proof-scenarios/library-sync.cjs --out=/tmp/pond-proof --theme=light
```

```bash
node apps/ios/scripts/local-bucket.mjs /tmp/pond-bucket 9100
```

In the app, connect to endpoint `http://127.0.0.1:9100`, bucket `pond`, any keys, then the sync password `correct horse battery`. The local bucket doesn't check signatures, so use it only on your own machine.

## Test

```bash
swift test --package-path apps/ios/PondSync
```

The tests read `packages/sync/test-vectors/`: `v1.json` for the crypto and merge vectors, and `bucket-v1/`, a Library the TypeScript engine synced. Swift has to settle every path in it the way a new desktop device does. After a deliberate format change, write both again with `POND_SYNC_WRITE_VECTORS=1 pnpm --filter @pond/sync test`.

`phone-v1/` goes the other way: what the Swift writer adds to `bucket-v1`, which the TypeScript engine must sync into a computer's Library. Write it again with `POND_SYNC_WRITE_VECTORS=1 swift test --package-path apps/ios/PondSync --filter writesThePhoneFixture`.

The app's own tests run with `xcodebuild test -project apps/ios/Pond.xcodeproj -scheme Pond -destination 'platform=iOS Simulator,name=iPhone 18 Pro'` after `xcodegen generate`.

`POND_SCRYPT_TIMING=1 swift test -c release --filter scryptAtTheRealSettings` times the password key at the settings new Libraries use.
