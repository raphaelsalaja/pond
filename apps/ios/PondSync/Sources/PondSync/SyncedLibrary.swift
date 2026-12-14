import Foundation

/// A synced Library as the phone holds it: the bucket's logs read into SQLite, and every
/// Save's record indexed for the grid and search. Files are fetched only when asked for.
public actor SyncedLibrary {
  public let manifest: LibraryManifest
  private let reader: LibraryReader
  private let state: SQLiteState
  private let index: SaveIndex

  /// `database` is this Library's own SQLite file. It's created when missing.
  public init(remote: RemoteStore, keys: LibraryKeys, manifest: LibraryManifest, database: URL) throws {
    try FileManager.default.createDirectory(
      at: database.deletingLastPathComponent(), withIntermediateDirectories: true)
    let db = try Database(path: database.path(percentEncoded: false))
    self.manifest = manifest
    state = try SQLiteState(db)
    index = try SaveIndex(db)
    reader = LibraryReader(remote: remote, keys: keys, state: state)
  }

  /// When this phone last finished reading the bucket.
  public func pulledAt() throws -> Date? {
    try state.meta("pulledAt").flatMap { ISO8601DateFormatter().date(from: $0) }
  }

  /// Reads what's new and updates the index. Returns how many Saves changed.
  @discardableResult
  public func refresh() async throws -> Int {
    let changed = try await reader.pull()
    let indexed = try state.meta("indexed") == "1"
    let paths = indexed ? Array(changed) : try await reader.paths()
    var count = 0
    for path in paths {
      guard let folder = Self.saveFolder(ofRecord: path) else { continue }
      switch try await reader.resolve(path) {
      case .deleted:
        try index.remove(folder: folder)
      case .entry(let entry):
        if let record = JSON.parse(try await reader.content(of: entry)) {
          try index.put(folder: folder, record: record)
        }
      case .merged(let record):
        try index.put(folder: folder, record: record)
      }
      count += 1
    }
    try state.setMeta("indexed", "1")
    return count
  }

  public func count() throws -> Int { try index.count() }

  public func recent(limit: Int = 200, offset: Int = 0) throws -> [SaveSummary] {
    try index.recent(limit: limit, offset: offset)
  }

  public func search(_ text: String, limit: Int = 200) throws -> [SaveSummary] {
    try index.search(text, limit: limit)
  }

  public func save(folder: String) throws -> SaveSummary? { try index.save(folder: folder) }

  /// The current version of a Save's file: its sha256 names it in a cache, and `fileData` fetches it.
  public func version(folder: String, file: SaveFile) async throws -> Entry? {
    if case .entry(let entry) = try await reader.resolve("\(folder)/\(file.path)") { return entry }
    return nil
  }

  public func fileData(_ entry: Entry) async throws -> Data { try await reader.content(of: entry) }

  /// `items/<id>.info` for `items/<id>.info/info.json`, and nil for any other path.
  static func saveFolder(ofRecord path: String) -> String? {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "items", parts[1].hasSuffix(".info"), parts[2] == "info.json"
    else { return nil }
    return "\(parts[0])/\(parts[1])"
  }
}
