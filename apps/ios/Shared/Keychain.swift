import Foundation
import PondSync
import Security

/// Where a Library syncs: a bucket the person owns, or Pond Sync.
enum LibraryPlace: Hashable, Sendable {
  case bucket(BucketSettings)
  case pondSync(PondSyncSettings)

  var store: any RemoteStore {
    switch self {
    case .bucket(let bucket): S3Store(settings: bucket)
    case .pondSync(let settings): PondSyncStore(settings: settings)
    }
  }
}

/// What this iPhone needs to reopen its Library: where it syncs and the unlocked Library key.
/// It lives only in this device's Keychain, never in iCloud Keychain or a backup. The app group
/// doubles as the access group, so the share extension can send to the same place.
struct SavedLibrary: Codable, Sendable {
  var place: LibraryPlace
  var libraryKey: Data
  var manifest: LibraryManifest

  init(place: LibraryPlace, libraryKey: Data, manifest: LibraryManifest) {
    self.place = place
    self.libraryKey = libraryKey
    self.manifest = manifest
  }

  /// Stored as `bucket` or `pondSync` beside the key, so a Library saved before Pond Sync still opens.
  private enum CodingKeys: String, CodingKey { case bucket, pondSync, libraryKey, manifest }

  init(from decoder: any Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    if let settings = try container.decodeIfPresent(PondSyncSettings.self, forKey: .pondSync) {
      place = .pondSync(settings)
    } else {
      place = .bucket(try container.decode(BucketSettings.self, forKey: .bucket))
    }
    libraryKey = try container.decode(Data.self, forKey: .libraryKey)
    manifest = try container.decode(LibraryManifest.self, forKey: .manifest)
  }

  func encode(to encoder: any Encoder) throws {
    var container = encoder.container(keyedBy: CodingKeys.self)
    switch place {
    case .bucket(let bucket): try container.encode(bucket, forKey: .bucket)
    case .pondSync(let settings): try container.encode(settings, forKey: .pondSync)
    }
    try container.encode(libraryKey, forKey: .libraryKey)
    try container.encode(manifest, forKey: .manifest)
  }
}

enum Keychain {
  private static let service = "so.pond.ios.library"
  private static let account = "current"
  private static let accessGroup = AppGroup.identifier

  private static var query: [String: Any] {
    [
      kSecClass as String: kSecClassGenericPassword,
      kSecAttrService as String: service,
      kSecAttrAccount as String: account,
      kSecAttrSynchronizable as String: false,
      kSecAttrAccessGroup as String: accessGroup,
    ]
  }

  static func load() -> SavedLibrary? {
    var search = query
    search[kSecReturnData as String] = true
    search[kSecMatchLimit as String] = kSecMatchLimitOne
    var result: AnyObject?
    guard SecItemCopyMatching(search as CFDictionary, &result) == errSecSuccess,
      let data = result as? Data
    else { return nil }
    return try? JSONDecoder().decode(SavedLibrary.self, from: data)
  }

  static func save(_ library: SavedLibrary) throws {
    let data = try JSONEncoder().encode(library)
    SecItemDelete(query as CFDictionary)
    var item = query
    item[kSecValueData as String] = data
    item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
    let status = SecItemAdd(item as CFDictionary, nil)
    guard status == errSecSuccess else {
      throw NSError(domain: NSOSStatusErrorDomain, code: Int(status))
    }
  }

  static func delete() {
    SecItemDelete(query as CFDictionary)
  }
}
