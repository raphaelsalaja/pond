import Foundation

/// A synced Library as the phone holds it: the bucket's logs read into SQLite, and every
/// Save's record indexed for the grid and search. Files are fetched only when asked for.
/// The phone saves by sending a request, which a computer turns into a Save (PROTOCOL.md "Requests").
public actor SyncedLibrary {
  public let manifest: LibraryManifest
  private let reader: LibraryReader
  private let writer: LibraryWriter
  private let state: SQLiteState
  private let index: SaveIndex
  /// Reading, indexing and writing share one SQLite connection, so they take turns.
  private var last: Task<Void, Never> = Task {}

  /// `database` is this Library's own SQLite file. It's created when missing. `deviceName` names this device to the others.
  public init(
    remote: RemoteStore, keys: LibraryKeys, manifest: LibraryManifest, database: URL,
    deviceName: String = "iPhone"
  ) throws {
    try FileManager.default.createDirectory(
      at: database.deletingLastPathComponent(), withIntermediateDirectories: true)
    let db = try Database(path: database.path(percentEncoded: false))
    self.manifest = manifest
    state = try SQLiteState(db)
    index = try SaveIndex(db)
    reader = LibraryReader(remote: remote, keys: keys, state: state)
    writer = try LibraryWriter(remote: remote, keys: keys, state: state, deviceName: deviceName)
  }

  /// Runs `work` after everything queued before it, so two writers never share a transaction.
  private func serial<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
    let previous = last
    let task = Task {
      await previous.value
      return try await work()
    }
    last = Task { _ = try? await task.value }
    return try await task.value
  }

  /// When this phone last finished reading the bucket.
  public func pulledAt() throws -> Date? {
    try state.meta("pulledAt").flatMap { ISO8601DateFormatter().date(from: $0) }
  }

  /// Reads what's new and updates the index. Returns how many Saves changed.
  @discardableResult
  public func refresh() async throws -> Int {
    try await serial { try await self.pullAndIndex() }
  }

  private func pullAndIndex() async throws -> Int {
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

  // MARK: Requests

  /// Asks a computer to capture `url`, as the browser extension does.
  public func requestLink(_ url: URL, deviceName: String = "iPhone") async throws {
    let id = SaveRequest.newId()
    let body = try SaveRequest.encode(
      SaveRequest(kind: .link, url: url.absoluteString, files: nil, createdAt: LibraryWriter.iso(Date()), deviceName: deviceName))
    let staged = try Self.stage(body)
    defer { try? FileManager.default.removeItem(at: staged) }
    try await commit([.write(path: "\(SaveRequest.folder)/\(id)/\(SaveRequest.file)", file: staged)])
  }

  /// Asks a computer to import `files` as one Save. Each keeps its name, made plain and unique.
  public func requestFiles(_ files: [URL], deviceName: String = "iPhone") async throws {
    guard !files.isEmpty else { return }
    let id = SaveRequest.newId()
    let names = SaveRequest.plainNames(files.map(\.lastPathComponent))
    let body = try SaveRequest.encode(
      SaveRequest(kind: .files, url: nil, files: names, createdAt: LibraryWriter.iso(Date()), deviceName: deviceName))
    let staged = try Self.stage(body)
    defer { try? FileManager.default.removeItem(at: staged) }
    let folder = "\(SaveRequest.folder)/\(id)"
    var changes: [FileChange] = zip(names, files).map { .write(path: "\(folder)/\($0)", file: $1) }
    /// `request.json` goes last, so a computer never sees it before the files it names.
    changes.append(.write(path: "\(folder)/\(SaveRequest.file)", file: staged))
    try await commit(changes)
  }

  private func commit(_ changes: [FileChange]) async throws {
    try await serial { [writer] in _ = try await writer.commit(changes) }
  }

  /// Requests no computer has turned into a Save yet, from this device or any other, newest first.
  public func pendingRequests() async throws -> [PendingRequest] {
    var out: [PendingRequest] = []
    for path in try state.headPaths() {
      guard let id = SaveRequest.id(ofRequestFile: path) else { continue }
      guard case .entry(let entry) = try await reader.resolve(path),
        let request = try? JSONDecoder().decode(SaveRequest.self, from: try await reader.content(of: entry))
      else { continue }
      out.append(PendingRequest(id: id, request: request))
    }
    return out.sorted { $0.request.createdAt > $1.request.createdAt }
  }

  private static func stage(_ data: Data) throws -> URL {
    let url = FileManager.default.temporaryDirectory.appending(path: "pond-request-\(UUID().uuidString).json")
    try data.write(to: url)
    return url
  }

  /// `items/<id>.info` for `items/<id>.info/info.json`, and nil for any other path.
  static func saveFolder(ofRecord path: String) -> String? {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "items", parts[1].hasSuffix(".info"), parts[2] == "info.json"
    else { return nil }
    return "\(parts[0])/\(parts[1])"
  }
}

/// What `requests/<id>/request.json` holds.
public struct SaveRequest: Codable, Sendable, Equatable {
  public enum Kind: String, Codable, Sendable { case link, files }
  public var kind: Kind
  public var url: String?
  public var files: [String]?
  public var createdAt: String
  public var deviceName: String?

  public init(kind: Kind, url: String?, files: [String]?, createdAt: String, deviceName: String?) {
    self.kind = kind
    self.url = url
    self.files = files
    self.createdAt = createdAt
    self.deviceName = deviceName
  }

  static let folder = "requests"
  static let file = "request.json"

  static func newId() -> String {
    (0..<16).map { _ in String(format: "%02x", UInt8.random(in: 0...255)) }.joined()
  }

  static func encode(_ request: SaveRequest) throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
    return try encoder.encode(request)
  }

  /// The request's id for `requests/<id>/request.json`, and nil for any other path.
  static func id(ofRequestFile path: String) -> String? {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == Substring(folder), parts[2] == Substring(file) else { return nil }
    return String(parts[1])
  }

  /// Names a computer accepts: no folders, nothing hidden, not `request.json`, and no two alike.
  static func plainNames(_ names: [String]) -> [String] {
    var used: Set<String> = [file]
    return names.enumerated().map { offset, raw in
      var name = raw.replacingOccurrences(of: "/", with: "-").replacingOccurrences(of: "\\", with: "-")
        .replacingOccurrences(of: "\0", with: "")
      while name.hasPrefix(".") { name.removeFirst() }
      if name.isEmpty { name = "file-\(offset + 1)" }
      let base = (name as NSString).deletingPathExtension
      let ext = (name as NSString).pathExtension
      var candidate = name
      var n = 2
      while used.contains(candidate.lowercased()) || used.contains(candidate) {
        candidate = ext.isEmpty ? "\(base) \(n)" : "\(base) \(n).\(ext)"
        n += 1
      }
      used.insert(candidate.lowercased())
      return candidate
    }
  }
}

public struct PendingRequest: Sendable, Identifiable, Equatable {
  public var id: String
  public var request: SaveRequest
}
