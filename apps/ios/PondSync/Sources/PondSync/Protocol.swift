import Foundation

/// The bucket format this package reads. A newer format is refused, not guessed at.
public let formatVersion = 1

/// One device's version of one file. `counter` starts at 1 and only grows, per device.
public struct Version: Codable, Hashable, Sendable {
  public var device: String
  public var counter: Int

  public init(device: String, counter: Int) {
    self.device = device
    self.counter = counter
  }

  /// `device:counter`, the id every store keys versions by.
  public var id: String { "\(device):\(counter)" }

  public init?(id: String) {
    guard let split = id.lastIndex(of: ":"), let counter = Int(id[id.index(after: split)...])
    else { return nil }
    self.init(device: String(id[..<split]), counter: counter)
  }
}

struct TagRef: Codable, Hashable, Sendable {
  let id, name: String
}

struct TagRename: Codable, Hashable, Sendable {
  let id, from, to: String
}

/// One state of one file: its content, or that it was deleted.
public struct Entry: Codable, Hashable, Sendable {
  /// Relative to the Library root, `/`-separated, NFC.
  public var path: String
  public var version: Version
  /// The versions this one replaced. Empty for a file seen for the first time.
  public var basedOn: [Version]
  public var deleted: Bool
  public var size: Int
  public var mtimeMs: Double
  /// Hex SHA-256 of the whole file. Empty when deleted.
  public var sha256: String
  /// Chunk ids in order. Empty when deleted or inline.
  public var chunks: [String]
  /// Base64 of the whole file, for files of 8 KiB or less.
  public var inline: String?
  var tagRenames: [TagRename]?
  var tagRefs: [TagRef?]?
}

/// `v1/devices/<device>/log/<seq>`: what one device changed in one sync.
public struct Batch: Codable, Sendable {
  public var device: String
  public var deviceName: String
  public var seq: Int
  /// Hex SHA-256 of the sealed `log/<seq - 1>`, or empty at seq 1.
  public var prev: String
  public var createdAt: String
  public var entries: [Entry]
}

/// `v1/devices/<device>/head`: the last batch a device committed. Readers never read past it.
public struct Head: Codable, Sendable {
  public var seq: Int
  /// Hex SHA-256 of the sealed `log/<seq>`, or empty when `seq` is 0.
  public var last: String
  /// The seq `snapshot` covers, or 0 when there's none.
  public var snapshotSeq: Int
  public var deviceName: String
}

/// `v1/devices/<device>/snapshot`: the device's entries that were still current at `seq`.
public struct Snapshot: Codable, Sendable {
  public var device: String
  public var seq: Int
  /// Hex SHA-256 of the sealed `log/<seq>`.
  public var last: String
  public var entries: [Entry]
}

public struct KdfParams: Codable, Sendable {
  /// Always `scrypt` in format 1.
  public var algorithm: String
  /// Base64.
  public var salt: String
  /// scrypt's N.
  public var cost: Int
  /// scrypt's r.
  public var blockSize: Int
  /// scrypt's p.
  public var parallelization: Int
}

public struct WrappedKey: Codable, Sendable {
  public enum Kind: String, Codable, Sendable {
    case password
    case recovery
  }

  public var kind: Kind
  public var kdf: KdfParams
  /// Base64 of a sealed box holding the 32-byte Library key.
  public var sealed: String
}

/// `v1/library.json`, the only object stored in the clear. It holds no names and no content.
public struct LibraryManifest: Codable, Sendable {
  public var format: Int
  public var libraryId: String
  public var createdAt: String
  public var keys: [WrappedKey]
}

/// Where each object lives, relative to the store's prefix.
public enum RemoteKeys {
  public static let manifest = "v1/library.json"
  public static let devices = "v1/devices/"

  public static func head(_ device: String) -> String { "v1/devices/\(device)/head" }

  public static func batch(_ device: String, _ seq: Int) -> String {
    let number = String(seq)
    let padded = String(repeating: "0", count: max(0, 10 - number.count)) + number
    return "v1/devices/\(device)/log/\(padded)"
  }

  public static func snapshot(_ device: String) -> String { "v1/devices/\(device)/snapshot" }

  public static func chunk(_ id: String) -> String { "v1/objects/\(id.prefix(2))/\(id)" }
}

/// Rejects paths that could land outside the Library or in a hidden folder, as PROTOCOL.md "Records" says.
func isSafePath(_ path: String) -> Bool {
  if path.contains("\\") || path.contains("\0") { return false }
  let parts = path.split(separator: "/", omittingEmptySubsequences: false)
  return !parts.isEmpty && parts.allSatisfy { !$0.isEmpty && !$0.hasPrefix(".") }
}
