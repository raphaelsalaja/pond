import Foundation

/// Where a Library's files come from: a bucket's encrypted logs, or a Library folder the phone
/// can open, such as one in iCloud Drive. `SyncedLibrary` reads, indexes and writes through it.
protocol LibrarySource: Sendable {
  /// Reads what's new. Returns the paths that changed, with any an earlier refresh didn't get to index.
  func pull() async throws -> Set<String>
  /// Every path the source knows, to index from scratch.
  func paths() async throws -> [String]
  /// Every file of one Save, so it can be deleted.
  func paths(inFolder folder: String) async throws -> [String]
  func resolve(_ path: String) async throws -> Resolved
  func content(of entry: Entry) async throws -> Data
  func commit(_ changes: [FileChange]) async throws
}

/// A Library synced through a bucket, PROTOCOL.md's format.
struct BucketSource: LibrarySource {
  let reader: LibraryReader
  let writer: LibraryWriter
  let state: SQLiteState

  func pull() async throws -> Set<String> { try await reader.pull() }
  func paths() async throws -> [String] { try await reader.paths() }

  func paths(inFolder folder: String) async throws -> [String] {
    var out: [String] = []
    for path in try state.headPaths() where path.hasPrefix("\(folder)/") {
      if case .deleted = try await reader.resolve(path) { continue }
      out.append(path)
    }
    return out
  }

  func resolve(_ path: String) async throws -> Resolved { try await reader.resolve(path) }
  func content(of entry: Entry) async throws -> Data { try await reader.content(of: entry) }
  func commit(_ changes: [FileChange]) async throws { _ = try await writer.commit(changes) }
}
