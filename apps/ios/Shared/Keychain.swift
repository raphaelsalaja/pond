import Foundation
import PondSync
import Security

/// What this iPhone needs to reopen its Library: the bucket's keys and the unlocked Library key.
/// It lives only in this device's Keychain, never in iCloud Keychain or a backup. The app group
/// doubles as the access group, so the share extension can send to the same bucket.
struct SavedLibrary: Codable, Sendable {
  var bucket: BucketSettings
  var libraryKey: Data
  var manifest: LibraryManifest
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
