import Foundation
import Synchronization

/// A Library as the phone holds it: every Save's record indexed in SQLite for the grid and
/// search, read from a bucket's logs or straight from a Library folder. Files are fetched only
/// when asked for. The phone saves by sending a request, which a computer turns into a Save
/// (PROTOCOL.md "Requests").
public actor SyncedLibrary {
  /// The bucket's `library.json`, or nil for a Library folder.
  public let manifest: LibraryManifest?
  private let source: any LibrarySource
  private let state: SQLiteState
  private let index: SaveIndex
  private let db: Database
  /// The index on its own connection, for reading without waiting on a refresh.
  public nonisolated let reader: LibraryIndex
  /// How many records are indexed in one transaction while refreshing.
  private static let batchSize = 250
  /// How many records in a row can't be read before a refresh stops asking for more.
  private static let missLimit = 3
  /// Reading, indexing and writing share one SQLite connection, so they take turns.
  private var last: Task<Void, Never> = Task {}
  private let changed = Mutex(LibraryChanges())
  /// What has changed since this Library opened. It never waits on a refresh.
  public nonisolated var changes: LibraryChanges { changed.withLock { $0 } }

  /// `database` is this Library's own SQLite file. It's created when missing. `deviceName` names this device to the others.
  public init(
    remote: RemoteStore, keys: LibraryKeys, manifest: LibraryManifest, database: URL,
    deviceName: String = "iPhone"
  ) throws {
    let db = try Self.open(database)
    let state = try SQLiteState(db)
    self.manifest = manifest
    self.state = state
    self.db = db
    let writer = try LibraryWriter(remote: remote, keys: keys, state: state, deviceName: deviceName)
    source = BucketSource(reader: writer.reader, writer: writer, state: state)
    index = try SaveIndex(db)
    reader = try LibraryIndex(database: database, folder: nil)
    /// The index changed shape and was emptied: index every record again on the next refresh.
    if index.rebuilt { try state.setMeta("indexed", "0") }
  }

  /// Opens a Library folder in place, such as one in iCloud Drive. The caller keeps access to
  /// `folder` while the Library is open.
  public init(folder: URL, database: URL) throws {
    let db = try Self.open(database)
    let state = try SQLiteState(db)
    manifest = nil
    self.state = state
    self.db = db
    source = try FolderSource(root: folder, db: db, state: state)
    index = try SaveIndex(db)
    reader = try LibraryIndex(database: database, folder: folder)
    if index.rebuilt { try state.setMeta("indexed", "0") }
  }

  private static func open(_ database: URL) throws -> Database {
    try FileManager.default.createDirectory(
      at: database.deletingLastPathComponent(), withIntermediateDirectories: true)
    return try Database(path: database.path(percentEncoded: false))
  }

  /// Runs `work` after everything queued before it, so two writers never share a transaction.
  /// Every refresh, edit and request goes through here, so each counts as a change once it's
  /// written. One that fails counts too, as it may have written part of its work.
  private func serial<T: Sendable>(_ work: @escaping @Sendable () async throws -> T) async throws -> T {
    let previous = last
    let task = Task {
      await previous.value
      defer { changed.withLock { $0.library += 1 } }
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

  /// One change to the index, read from the source before it's written.
  private enum IndexChange {
    case put(folder: String, record: JSON)
    case remove(folder: String)
    case extra(folder: String, text: String)
  }

  /// A record that can't be read doesn't hold back the rest. It's reported once, after they're indexed,
  /// then tried again once in each refresh, after everything new.
  private func pullAndIndex() async throws -> Int {
    let changed = try await source.pull()
    let indexed = try state.meta("indexed") == "1"
    let paths = indexed ? Array(changed) : try await source.paths()
    let failedBefore = try state.unreadable()
    let retried = Set(failedBefore)
    var count = 0
    var batch: [IndexChange] = []
    var done = Set<String>()
    /// Many records to one transaction: a commit per record made a first open take minutes.
    func flush() throws {
      guard !done.isEmpty else { return }
      let changes = batch
      let handled = done
      batch = []
      done = []
      try db.transaction {
        for change in changes {
          switch change {
          case .put(let folder, let record): try index.put(folder: folder, record: record)
          case .remove(let folder): try index.remove(folder: folder)
          case .extra(let folder, let text): try index.setExtra(folder: folder, synced: text)
          }
        }
        try state.clearUnindexed(indexed ? handled : handled.intersection(retried))
      }
    }
    var misses = 0
    func read(_ path: String) async throws {
      if let folder = Self.saveFolder(of: path, file: "enrichment.json") {
        batch.append(.extra(folder: folder, text: try await enrichmentText(path)))
        misses = 0
      } else if let folder = Self.saveFolder(ofRecord: path) {
        switch try await source.resolve(path) {
        case .deleted:
          batch.append(.remove(folder: folder))
        case .entry(let entry):
          if let record = JSON.parse(try await source.content(of: entry)) {
            batch.append(.put(folder: folder, record: record))
          }
        case .merged(let record):
          batch.append(.put(folder: folder, record: record))
        }
        count += 1
        misses = 0
      }
      done.insert(path)
    }
    /// Returns why `path` can't be read, or throws when nothing can. What was read before it is indexed first.
    func attempt(_ path: String) async throws -> (any Error)? {
      do {
        try await read(path)
      } catch {
        try state.markUnreadable(path)
        misses += 1
        guard SyncError.stopsReading(error) else { return error }
        try flush()
        throw error
      }
      if batch.count >= Self.batchSize { try flush() }
      return nil
    }
    var failure: (any Error)?
    for path in paths where !retried.contains(path) {
      guard let error = try await attempt(path) else { continue }
      failure = failure ?? error
      if misses == Self.missLimit {
        try flush()
        throw error
      }
    }
    try flush()
    try state.setMeta("indexed", "1")
    misses = 0
    for path in failedBefore where misses < Self.missLimit { _ = try await attempt(path) }
    try flush()
    if let failure { throw failure }
    return count
  }

  /// The desktop's captions and recognized text for a Save, for search.
  private func enrichmentText(_ path: String) async throws -> String {
    switch try await source.resolve(path) {
    case .deleted:
      return ""
    case .entry(let entry):
      return JSON.parse(try await source.content(of: entry)).map(SaveIndex.enrichmentText) ?? ""
    case .merged(let doc):
      return SaveIndex.enrichmentText(doc)
    }
  }

  /// Makes text this phone read in a Save's image searchable here. It isn't synced: the desktop reads its own.
  public func setRecognizedText(folder: String, text: String) throws {
    try index.setExtra(folder: folder, local: text)
    changed.withLock { $0.text += 1 }
  }

  /// Text this phone already read in a Save's image, so it isn't read twice.
  public func recognizedText(folder: String) throws -> String? { try index.localText(folder: folder) }

  public func count() throws -> Int { try index.count() }

  public func recent(limit: Int = 200, offset: Int = 0) throws -> [SaveSummary] {
    try index.recent(limit: limit, offset: offset)
  }

  public func search(_ text: String, limit: Int = 200) throws -> [SaveSummary] {
    try index.search(text, limit: limit)
  }

  public func save(folder: String) throws -> SaveSummary? { try index.save(folder: folder) }

  public func saves(_ query: SaveQuery, limit: Int = 200, offset: Int = 0) throws -> [SaveSummary] {
    try index.saves(query, limit: limit, offset: offset)
  }

  public func count(_ query: SaveQuery) throws -> Int { try index.count(query) }
  public func tags() throws -> [Facet] { try index.tags() }
  public func sites() throws -> [Facet] { try index.sites() }
  public func folderCounts() throws -> [String: Int] { try index.folderCounts() }

  // MARK: Editing

  /// Applies `edits` to a Save's `info.json` and writes it as this device's version. Another
  /// device's edit to the same Save merges with it, field by field.
  @discardableResult
  public func edit(folder: String, _ edits: [SaveEdit]) async throws -> SaveSummary {
    try await serial { try await self.writeRecord(folder: folder, edits) }
  }

  private func writeRecord(folder: String, _ edits: [SaveEdit]) async throws -> SaveSummary {
    let path = "\(folder)/info.json"
    guard var record = try await currentJSON(path) else { throw SyncError.missingObject(path) }
    let now = Date()
    for edit in edits { edit.apply(to: &record, now: now) }
    try await writeJSON(path, record)
    try index.put(folder: folder, record: record)
    return SaveIndex.summary(folder: folder, record: record)
  }

  /// Deletes every file of a Save from the Library, on every device. It can't be undone.
  public func deleteForever(folder: String) async throws {
    try await serial { try await self.removeFolder(folder) }
  }

  private func removeFolder(_ folder: String) async throws {
    var paths = try await source.paths(inFolder: folder)
    /// The record goes first, so a computer drops the Save before its files disappear.
    paths.sort { lhs, _ in lhs.hasSuffix("/info.json") }
    if !paths.isEmpty { try await source.commit(paths.map { .delete(path: $0) }) }
    try index.remove(folder: folder)
  }

  // MARK: Folders

  private var organizationCache: (sha: String, folders: [LibraryFolder])?

  /// The Library's folders, from `organization.json`.
  public func folders() async throws -> [LibraryFolder] {
    switch try await source.resolve(Organization.path) {
    case .deleted:
      return []
    case .merged(let document):
      return Organization.folders(document)
    case .entry(let entry):
      if let cached = organizationCache, cached.sha == entry.sha256 { return cached.folders }
      let folders = Organization.folders(JSON.parse(try await source.content(of: entry)))
      organizationCache = (entry.sha256, folders)
      return folders
    }
  }

  private var settingsCache: (sha: String, ids: [String])?

  /// The folders the desktop pinned to Quick Access, in its order, from `settings.json`.
  public func quickAccess() async throws -> [String] {
    switch try await source.resolve(LibrarySettings.path) {
    case .deleted:
      return []
    case .merged(let document):
      return LibrarySettings.quickAccess(document)
    case .entry(let entry):
      if let cached = settingsCache, cached.sha == entry.sha256 { return cached.ids }
      let ids = LibrarySettings.quickAccess(JSON.parse(try await source.content(of: entry)))
      settingsCache = (entry.sha256, ids)
      return ids
    }
  }

  /// Makes a folder, at the top or inside `parentId`.
  @discardableResult
  public func createFolder(name: String, parentId: String? = nil) async throws -> LibraryFolder {
    try await serial {
      let id = Organization.newId()
      let document = try await self.currentJSON(Organization.path)
      let updated = Organization.adding(document, name: name, parentId: parentId, id: id, now: Date())
      try await self.writeJSON(Organization.path, updated)
      guard let folder = Organization.folders(updated).first(where: { $0.id == id }) else {
        throw SyncError.malformed(Organization.path)
      }
      return folder
    }
  }

  public func renameFolder(id: String, to name: String) async throws {
    try await serial {
      guard let document = try await self.currentJSON(Organization.path) else { return }
      try await self.writeJSON(Organization.path, Organization.renaming(document, id: id, to: name, now: Date()))
    }
  }

  /// What a JSON file holds now, merged when two devices changed it, or nil when it's deleted.
  private func currentJSON(_ path: String) async throws -> JSON? {
    switch try await source.resolve(path) {
    case .deleted: return nil
    case .merged(let value): return value
    case .entry(let entry):
      guard let value = JSON.parse(try await source.content(of: entry)) else { throw SyncError.malformed(path) }
      return value
    }
  }

  private func writeJSON(_ path: String, _ value: JSON) async throws {
    let staged = try Self.stage(try value.encoded())
    defer { try? FileManager.default.removeItem(at: staged) }
    try await source.commit([.write(path: path, file: staged)])
  }

  /// The current version of a Save's file: its sha256 names it in a cache, and `fileData` fetches it.
  public func version(folder: String, file: SaveFile) async throws -> Entry? {
    if case .entry(let entry) = try await source.resolve("\(folder)/\(file.path)") { return entry }
    return nil
  }

  public func fileData(_ entry: Entry) async throws -> Data { try await source.content(of: entry) }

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
    try await serial { [source] in try await source.commit(changes) }
  }

  /// Requests no computer has turned into a Save yet, from this device or any other, newest first.
  public func pendingRequests() async throws -> [PendingRequest] {
    var out: [PendingRequest] = []
    for path in try await source.paths() {
      guard let id = SaveRequest.id(ofRequestFile: path) else { continue }
      guard case .entry(let entry) = try await source.resolve(path),
        let request = try? JSONDecoder().decode(SaveRequest.self, from: try await source.content(of: entry))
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
  static func saveFolder(ofRecord path: String) -> String? { saveFolder(of: path, file: "info.json") }

  /// `items/<id>.info` for `items/<id>.info/<file>`, and nil for any other path.
  static func saveFolder(of path: String, file: String) -> String? {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    guard parts.count == 3, parts[0] == "items", parts[1].hasSuffix(".info"), parts[2] == Substring(file)
    else { return nil }
    return "\(parts[0])/\(parts[1])"
  }
}

/// How much has changed in a Library since it opened. Keep the count from before a list was read,
/// and compare it later to tell whether the list is out of date.
public struct LibraryChanges: Equatable, Sendable {
  /// Refreshes, edits, deletions, folders and requests.
  var library = 0
  /// Text read in images on this phone, which only a search shows.
  var text = 0

  /// Whether a list read at `read` may be out of date, or was never read.
  public func isNewer(than read: LibraryChanges?, searching: Bool = false) -> Bool {
    guard let read else { return true }
    return library != read.library || (searching && text != read.text)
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
