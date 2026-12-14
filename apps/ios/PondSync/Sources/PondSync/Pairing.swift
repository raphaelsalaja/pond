import Foundation

/// What a computer's "Add iPhone" code holds: the bucket, its keys and the unlocked Library key.
/// It mirrors `packages/sync/src/pairing.ts`. Anyone holding it can read the Library.
public struct Pairing: Equatable, Sendable {
  public static let prefix = "pond://pair?c="

  public var bucket: BucketSettings
  public var libraryId: String
  public var libraryKey: Data

  private struct Body: Decodable {
    var v: Int
    var endpoint: String
    var region: String
    var bucket: String
    var accessKeyId: String
    var secretAccessKey: String
    var libraryId: String
    var libraryKey: String
  }

  /// Reads a `pond://pair?c=` link, or nil when it isn't one this version understands.
  public init?(link: String) {
    guard link.hasPrefix(Self.prefix) else { return nil }
    var encoded = String(link.dropFirst(Self.prefix.count))
      .replacingOccurrences(of: "-", with: "+")
      .replacingOccurrences(of: "_", with: "/")
    encoded += String(repeating: "=", count: (4 - encoded.count % 4) % 4)
    guard let json = Data(base64Encoded: encoded),
      let body = try? JSONDecoder().decode(Body.self, from: json),
      body.v == 1,
      ![body.region, body.bucket, body.accessKeyId, body.secretAccessKey, body.libraryId]
        .contains(where: \.isEmpty),
      let key = Data(base64Encoded: body.libraryKey), key.count == 32
    else { return nil }
    bucket = BucketSettings(
      endpoint: body.endpoint, region: body.region, bucket: body.bucket,
      accessKeyId: body.accessKeyId, secretAccessKey: body.secretAccessKey)
    libraryId = body.libraryId
    libraryKey = key
  }
}

extension RemoteLibrary {
  /// Opens the Library a pairing names. The bucket must hold that Library, and the key must open
  /// what its devices wrote, so a stale code from a Library that was set up again is refused.
  public static func open(
    _ remote: RemoteStore, pairing: Pairing
  ) async throws -> (keys: LibraryKeys, manifest: LibraryManifest) {
    guard let manifest = try await manifest(remote) else { throw SyncError.noLibrary }
    guard manifest.libraryId == pairing.libraryId else { throw SyncError.wrongSecret }
    let keys = LibraryKeys(libraryKey: pairing.libraryKey)
    if let device = try await remote.listFolders(RemoteKeys.devices).first {
      let key = RemoteKeys.head(device)
      if let box = try await remote.get(key) {
        _ = try Crypto.open(keys.logSealKey, box, context: key)
      }
    }
    return (keys, manifest)
  }
}
