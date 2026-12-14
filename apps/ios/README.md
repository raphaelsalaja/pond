# Pond for iPhone

A SwiftUI app that opens a Library synced through a bucket, with no computer on and no Pond account. It reads the same format the desktop app writes; [`packages/sync/PROTOCOL.md`](../../packages/sync/PROTOCOL.md) describes it.

- `PondSync/` is a Swift package with no UI: the format, scrypt, AES-GCM, an S3 client, the log reader, and a SQLite index of every Save.
- The app target comes in the next change.

## Test

```bash
swift test --package-path apps/ios/PondSync
```

The tests read `packages/sync/test-vectors/`: `v1.json` for the crypto and merge vectors, and `bucket-v1/`, a Library the TypeScript engine synced. Swift has to settle every path in it the way a new desktop device does. After a deliberate format change, write both again with `POND_SYNC_WRITE_VECTORS=1 pnpm --filter @pond/sync test`.

`POND_SCRYPT_TIMING=1 swift test -c release --filter scryptAtTheRealSettings` times the password key at the settings new Libraries use.
