import Foundation

/// Where a synced Library is kept: an S3-compatible bucket, Pond Sync, or a folder or memory in tests.
public protocol RemoteStore: Sendable {
  /// Nil when there's no object at `key`.
  func get(_ key: String) async throws -> Data?
  func put(_ key: String, _ body: Data) async throws
  func exists(_ key: String) async throws -> Bool
  /// The names of the folders directly under `prefix`, which ends in `/`.
  func listFolders(_ prefix: String) async throws -> [String]
}

/// A `RemoteStore` over a folder whose files are named by their keys, such as `packages/sync/test-vectors/bucket-v1/objects`.
public struct DirectoryStore: RemoteStore {
  public let root: URL

  public init(root: URL) { self.root = root }

  public func get(_ key: String) async throws -> Data? {
    try? Data(contentsOf: root.appending(path: key))
  }

  public func put(_ key: String, _ body: Data) async throws {
    let file = root.appending(path: key)
    try FileManager.default.createDirectory(
      at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try body.write(to: file, options: .atomic)
  }

  public func exists(_ key: String) async throws -> Bool {
    FileManager.default.fileExists(atPath: root.appending(path: key).path(percentEncoded: false))
  }

  public func listFolders(_ prefix: String) async throws -> [String] {
    let folder = root.appending(path: prefix)
    let names = (try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.isDirectoryKey])) ?? []
    return names.filter { (try? $0.resourceValues(forKeys: [.isDirectoryKey]).isDirectory) == true }
      .map(\.lastPathComponent).sorted()
  }
}

/// A `RemoteStore` in memory, for tests.
public actor MemoryStore: RemoteStore {
  public private(set) var objects: [String: Data] = [:]
  public private(set) var gets = 0

  public init(objects: [String: Data] = [:]) { self.objects = objects }

  public func get(_ key: String) async throws -> Data? {
    gets += 1
    return objects[key]
  }

  public func put(_ key: String, _ body: Data) async throws { objects[key] = body }

  public func exists(_ key: String) async throws -> Bool { objects[key] != nil }

  public func listFolders(_ prefix: String) async throws -> [String] {
    var names = Set<String>()
    for key in objects.keys where key.hasPrefix(prefix) {
      let rest = key.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false)
      if rest.count > 1, let name = rest.first, !name.isEmpty { names.insert(String(name)) }
    }
    return names.sorted()
  }
}
