import Foundation

/// A Library folder this iPhone opens in place, such as one in iCloud Drive, kept as a bookmark
/// so it opens again after a restart. It isn't secret, so it lives in the app group's settings,
/// where the share extension and Shortcuts can see that a Library is open.
struct FolderLink: Codable, Sendable, Equatable {
  var bookmark: Data
  /// The folder's name, such as `Archive.pond`.
  var name: String
  /// From the Library's `metadata.json`, so its index has a file of its own.
  var libraryId: String

  private static let key = "folderLink"
  private static var defaults: UserDefaults { UserDefaults(suiteName: AppGroup.identifier) ?? .standard }

  static func load() -> FolderLink? {
    defaults.data(forKey: key).flatMap { try? JSONDecoder().decode(FolderLink.self, from: $0) }
  }

  func save() throws { Self.defaults.set(try JSONEncoder().encode(self), forKey: Self.key) }

  static func delete() { defaults.removeObject(forKey: key) }

  /// Whether this iPhone has a Library open, through a bucket or a folder.
  static var anyLibrary: Bool { Keychain.load() != nil || load() != nil }
}
