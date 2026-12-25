import CryptoKit
import Foundation

/// A Library folder read and written in place, such as one in iCloud Drive that a computer
/// keeps there. Nothing is encrypted and there are no logs: the folder is the Library, and
/// iCloud moves its files. Reads and writes are coordinated, so iCloud downloads a file first
/// and never sees one half written.
///
/// The phone tracks only the files it indexes: `organization.json`, `settings.json`, each Save's `info.json`
/// and `enrichment.json`, and `requests/<id>/request.json`. Images and videos are read when opened.
final class FolderSource: LibrarySource, @unchecked Sendable {
  let root: URL
  private let db: Database
  private let state: SQLiteState

  init(root: URL, db: Database, state: SQLiteState) throws {
    self.root = root
    self.db = db
    self.state = state
    try db.execute(
      "CREATE TABLE IF NOT EXISTS folder_files (path TEXT PRIMARY KEY, mtime REAL NOT NULL, size INTEGER NOT NULL)")
  }

  // MARK: Reading

  func pull() async throws -> Set<String> {
    let found = try await Self.blocking { [root] in try Self.scan(root) }
    var known: [String: (Double, Int)] = [:]
    for row in try db.rows("SELECT path, mtime, size FROM folder_files") {
      guard case .text(let path) = row[0] else { continue }
      known[path] = (Self.double(row[1]), Self.int(row[2]))
    }
    var changed = try state.unindexed()
    try db.transaction {
      for (path, file) in found where known[path].map({ $0 != (file.mtime, file.size) }) ?? true {
        try db.run(
          "INSERT OR REPLACE INTO folder_files (path, mtime, size) VALUES (?, ?, ?)",
          [.text(path), .real(file.mtime), .integer(file.size)])
        changed.insert(path)
      }
      for path in known.keys where found[path] == nil {
        try db.run("DELETE FROM folder_files WHERE path = ?", [.text(path)])
        changed.insert(path)
      }
      try state.addUnindexed(changed)
    }
    /// Asks iCloud for every record it hasn't downloaded yet, all at once, before they're read one by one.
    let missing = found.filter(\.value.placeholder).map { root.appending(path: $0.key) }
    if !missing.isEmpty {
      try await Self.blocking {
        for url in missing { try? FileManager.default.startDownloadingUbiquitousItem(at: url) }
      }
    }
    try state.setMeta("pulledAt", ISO8601DateFormatter().string(from: Date()))
    return changed
  }

  func paths() async throws -> [String] {
    try db.rows("SELECT path FROM folder_files ORDER BY path").compactMap {
      if case .text(let path) = $0[0] { return path }
      return nil
    }
  }

  func paths(inFolder folder: String) async throws -> [String] {
    let base = root.appending(path: folder)
    return try await Self.blocking {
      let names = (try? FileManager.default.subpathsOfDirectory(atPath: base.path(percentEncoded: false))) ?? []
      return names.compactMap { name in
        var isFolder: ObjCBool = false
        let full = base.appending(path: name).path(percentEncoded: false)
        guard FileManager.default.fileExists(atPath: full, isDirectory: &isFolder), !isFolder.boolValue else { return nil }
        return "\(folder)/\(Self.realName(name))"
      }
    }
  }

  func resolve(_ path: String) async throws -> Resolved {
    guard Self.isSafe(path) else { throw SyncError.malformed(path) }
    let url = root.appending(path: path)
    guard let file = try await Self.blocking({ Self.stat(url) }) else { return .deleted }
    return .entry(
      Entry(
        path: path, version: Version(device: "folder", counter: 0), basedOn: [], deleted: false,
        size: file.size, mtimeMs: file.mtime * 1000,
        sha256: Self.versionName(path: path, mtime: file.mtime, size: file.size), chunks: [], inline: nil))
  }

  func content(of entry: Entry) async throws -> Data {
    let url = root.appending(path: entry.path)
    return try await Self.blocking { try Self.coordinatedRead(url) }
  }

  // MARK: Writing

  func commit(_ changes: [FileChange]) async throws {
    for change in changes where !Self.isSafe(change.path) { throw SyncError.malformed(change.path) }
    let written = try await Self.blocking { [root] in
      var written: [(String, Found?)] = []
      for change in changes {
        switch change {
        case .write(let path, let file):
          let url = root.appending(path: path)
          try Self.coordinatedWrite(from: file, to: url)
          written.append((path, Self.stat(url)))
        case .delete(let path):
          try Self.coordinatedDelete(root.appending(path: path), stopAt: root)
          written.append((path, nil))
        }
      }
      return written
    }
    /// What this phone wrote counts as read, so a request shows as waiting before the next refresh.
    try db.transaction {
      for (path, file) in written where Self.isTracked(path) {
        if let file {
          try db.run(
            "INSERT OR REPLACE INTO folder_files (path, mtime, size) VALUES (?, ?, ?)",
            [.text(path), .real(file.mtime), .integer(file.size)])
        } else {
          try db.run("DELETE FROM folder_files WHERE path = ?", [.text(path)])
        }
      }
    }
  }

  /// Whether `scan` lists this path.
  static func isTracked(_ path: String) -> Bool {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    switch parts.count {
    case 1: return parts[0] == "organization.json" || parts[0] == "settings.json"
    case 3:
      if parts[0] == "items" { return parts[1].hasSuffix(".info") && (parts[2] == "info.json" || parts[2] == "enrichment.json") }
      return parts[0] == Substring(SaveRequest.folder) && parts[2] == Substring(SaveRequest.file)
    default: return false
    }
  }

  // MARK: Files

  struct Found: Equatable {
    var mtime: Double
    var size: Int
    /// iCloud hasn't downloaded it, so only a `.<name>.icloud` stand-in is on the phone.
    var placeholder: Bool
  }

  /// The files the index reads, by path.
  static func scan(_ root: URL) throws -> [String: Found] {
    var found: [String: Found] = [:]
    func add(_ folder: String, only names: Set<String>) {
      let url = folder.isEmpty ? root : root.appending(path: folder)
      for (name, file) in list(url) where names.contains(name) {
        found[folder.isEmpty ? name : "\(folder)/\(name)"] = file
      }
    }
    add("", only: ["organization.json", "settings.json"])
    for (name, _) in list(root.appending(path: "items")) where name.hasSuffix(".info") {
      add("items/\(name)", only: ["info.json", "enrichment.json"])
    }
    for (name, _) in list(root.appending(path: SaveRequest.folder)) {
      add("\(SaveRequest.folder)/\(name)", only: [SaveRequest.file])
    }
    return found
  }

  /// A folder's entries by their real names, with a stand-in's own date and size.
  private static func list(_ url: URL) -> [(String, Found)] {
    let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
    let urls = (try? FileManager.default.contentsOfDirectory(at: url, includingPropertiesForKeys: Array(keys))) ?? []
    return urls.compactMap { url in
      let name = url.lastPathComponent
      let values = try? url.resourceValues(forKeys: keys)
      let file = Found(
        mtime: values?.contentModificationDate?.timeIntervalSince1970 ?? 0, size: values?.fileSize ?? 0,
        placeholder: isPlaceholder(name))
      return (realName(name), file)
    }
  }

  static func stat(_ url: URL) -> Found? {
    let keys: Set<URLResourceKey> = [.contentModificationDateKey, .fileSizeKey]
    for (candidate, placeholder) in [(url, false), (placeholderURL(url), true)] {
      guard FileManager.default.fileExists(atPath: candidate.path(percentEncoded: false)) else { continue }
      let values = try? candidate.resourceValues(forKeys: keys)
      return Found(
        mtime: values?.contentModificationDate?.timeIntervalSince1970 ?? 0, size: values?.fileSize ?? 0,
        placeholder: placeholder)
    }
    return nil
  }

  static func isPlaceholder(_ name: String) -> Bool { name.hasPrefix(".") && name.hasSuffix(".icloud") }

  /// `info.json` for `.info.json.icloud`, and the name itself otherwise.
  static func realName(_ name: String) -> String {
    let parts = name.split(separator: "/", omittingEmptySubsequences: false).map(String.init)
    guard let last = parts.last, isPlaceholder(last) else { return name }
    let real = String(last.dropFirst().dropLast(".icloud".count))
    return (parts.dropLast() + [real]).joined(separator: "/")
  }

  private static func placeholderURL(_ url: URL) -> URL {
    url.deletingLastPathComponent().appending(path: ".\(url.lastPathComponent).icloud")
  }

  /// Names one version of a file for the download cache: it changes whenever the file does.
  static func versionName(path: String, mtime: Double, size: Int) -> String {
    let digest = SHA256.hash(data: Data("\(path)\n\(mtime)\n\(size)".utf8))
    return digest.map { String(format: "%02x", $0) }.joined()
  }

  /// A relative path that stays inside the Library.
  static func isSafe(_ path: String) -> Bool {
    let parts = path.split(separator: "/", omittingEmptySubsequences: false)
    return !path.isEmpty && !path.hasPrefix("/") && !parts.contains { $0.isEmpty || $0 == "." || $0 == ".." }
  }

  private static func coordinatedRead(_ url: URL) throws -> Data {
    var failure: NSError?
    var result: Result<Data, Error> = .failure(CocoaError(.fileReadUnknown))
    NSFileCoordinator().coordinate(readingItemAt: url, options: [], error: &failure) { url in
      result = Result { try Data(contentsOf: url) }
    }
    if let failure { throw failure }
    return try result.get()
  }

  private static func coordinatedWrite(from source: URL, to destination: URL) throws {
    try FileManager.default.createDirectory(
      at: destination.deletingLastPathComponent(), withIntermediateDirectories: true)
    var failure: NSError?
    var result: Result<Void, Error> = .success(())
    NSFileCoordinator().coordinate(writingItemAt: destination, options: .forReplacing, error: &failure) { url in
      result = Result {
        let staged = url.deletingLastPathComponent().appending(path: ".pond-\(UUID().uuidString)")
        try FileManager.default.copyItem(at: source, to: staged)
        if FileManager.default.fileExists(atPath: url.path(percentEncoded: false)) {
          _ = try FileManager.default.replaceItemAt(url, withItemAt: staged)
        } else {
          try FileManager.default.moveItem(at: staged, to: url)
        }
      }
    }
    if let failure { throw failure }
    try result.get()
  }

  /// Deletes a file, then each folder above it that's left empty, up to `stopAt`.
  private static func coordinatedDelete(_ url: URL, stopAt root: URL) throws {
    var failure: NSError?
    var result: Result<Void, Error> = .success(())
    NSFileCoordinator().coordinate(writingItemAt: url, options: .forDeleting, error: &failure) { url in
      result = Result {
        for candidate in [url, placeholderURL(url)]
        where FileManager.default.fileExists(atPath: candidate.path(percentEncoded: false)) {
          try FileManager.default.removeItem(at: candidate)
        }
      }
    }
    if let failure { throw failure }
    try result.get()
    var folder = url.deletingLastPathComponent().standardizedFileURL
    let stop = root.standardizedFileURL.path(percentEncoded: false)
    while folder.path(percentEncoded: false).count > stop.count,
      let left = try? FileManager.default.contentsOfDirectory(atPath: folder.path(percentEncoded: false)),
      left.allSatisfy({ $0 == ".DS_Store" })
    {
      try? FileManager.default.removeItem(at: folder)
      folder = folder.deletingLastPathComponent()
    }
  }

  /// Runs file work off the caller's executor: a coordinated read can wait for a download.
  static func blocking<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
    try await withCheckedThrowingContinuation { continuation in
      DispatchQueue.global(qos: .userInitiated).async {
        continuation.resume(with: Result { try work() })
      }
    }
  }

  private static func double(_ value: Database.Value) -> Double {
    switch value {
    case .real(let number): return number
    case .integer(let number): return Double(number)
    default: return 0
    }
  }

  private static func int(_ value: Database.Value) -> Int {
    if case .integer(let number) = value { return number }
    return 0
  }
}
