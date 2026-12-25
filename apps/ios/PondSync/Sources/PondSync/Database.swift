import Foundation
import SQLite3

/// A thin wrapper over the system SQLite library. One serialized connection; `SyncedLibrary` keeps transactions from overlapping.
final class Database: @unchecked Sendable {
  private var handle: OpaquePointer?
  private var depth = 0

  init(path: String) throws {
    guard sqlite3_open_v2(path, &handle, SQLITE_OPEN_READWRITE | SQLITE_OPEN_CREATE | SQLITE_OPEN_FULLMUTEX, nil)
      == SQLITE_OK
    else { throw SyncError.malformed("database: \(path)") }
    try execute("PRAGMA journal_mode = WAL")
    try execute("PRAGMA foreign_keys = ON")
  }

  /// A second connection that only reads. With WAL it reads while the writer holds a transaction,
  /// so the grid and search never wait for a refresh to finish indexing.
  init(readingPath path: String) throws {
    guard sqlite3_open_v2(path, &handle, SQLITE_OPEN_READONLY | SQLITE_OPEN_FULLMUTEX, nil) == SQLITE_OK
    else { throw SyncError.malformed("database: \(path)") }
    sqlite3_busy_timeout(handle, 2000)
  }

  deinit { sqlite3_close_v2(handle) }

  enum Value {
    case text(String)
    case integer(Int)
    case real(Double)
    case null
  }

  func execute(_ sql: String) throws {
    guard sqlite3_exec(handle, sql, nil, nil, nil) == SQLITE_OK else { throw failure(sql) }
  }

  func run(_ sql: String, _ values: [Value] = []) throws {
    let statement = try prepare(sql, values)
    defer { sqlite3_finalize(statement) }
    let code = sqlite3_step(statement)
    guard code == SQLITE_DONE || code == SQLITE_ROW else { throw failure(sql) }
  }

  /// Each row as its columns, in the order the query names them.
  func rows(_ sql: String, _ values: [Value] = []) throws -> [[Value]] {
    let statement = try prepare(sql, values)
    defer { sqlite3_finalize(statement) }
    var out: [[Value]] = []
    while true {
      let code = sqlite3_step(statement)
      if code == SQLITE_DONE { break }
      guard code == SQLITE_ROW else { throw failure(sql) }
      out.append((0..<sqlite3_column_count(statement)).map { column in
        switch sqlite3_column_type(statement, column) {
        case SQLITE_INTEGER: return .integer(Int(sqlite3_column_int64(statement, column)))
        case SQLITE_FLOAT: return .real(sqlite3_column_double(statement, column))
        case SQLITE_TEXT: return .text(String(cString: sqlite3_column_text(statement, column)))
        default: return .null
        }
      })
    }
    return out
  }

  /// Nested calls join the outer transaction.
  func transaction<T>(_ run: () throws -> T) throws -> T {
    if depth > 0 { return try run() }
    try execute("BEGIN IMMEDIATE")
    depth += 1
    defer { depth -= 1 }
    do {
      let result = try run()
      try execute("COMMIT")
      return result
    } catch {
      try? execute("ROLLBACK")
      throw error
    }
  }

  private func prepare(_ sql: String, _ values: [Value]) throws -> OpaquePointer? {
    var statement: OpaquePointer?
    guard sqlite3_prepare_v2(handle, sql, -1, &statement, nil) == SQLITE_OK else { throw failure(sql) }
    let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
    for (index, value) in values.enumerated() {
      let position = Int32(index + 1)
      switch value {
      case .text(let text): sqlite3_bind_text(statement, position, text, -1, transient)
      case .integer(let number): sqlite3_bind_int64(statement, position, Int64(number))
      case .real(let number): sqlite3_bind_double(statement, position, number)
      case .null: sqlite3_bind_null(statement, position)
      }
    }
    return statement
  }

  private func failure(_ sql: String) -> SyncError {
    SyncError.malformed("SQLite: \(String(cString: sqlite3_errmsg(handle))) in \(sql.prefix(60))")
  }
}

extension Database.Value {
  var text: String? {
    if case .text(let value) = self { return value }
    return nil
  }

  var integer: Int? {
    switch self {
    case .integer(let value): return value
    case .real(let value): return Int(value)
    default: return nil
    }
  }

  var real: Double? {
    switch self {
    case .real(let value): return value
    case .integer(let value): return Double(value)
    default: return nil
    }
  }
}

/// A `StateStore` in SQLite, so the phone reads only what's new each time.
final class SQLiteState: StateStore, @unchecked Sendable {
  private let db: Database

  init(_ db: Database) throws {
    self.db = db
    try db.execute(
      """
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS entries (id TEXT PRIMARY KEY, path TEXT NOT NULL, body TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS heads (path TEXT PRIMARY KEY, ids TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS cursors (device TEXT PRIMARY KEY, seq INTEGER NOT NULL);
      """)
  }

  func meta(_ key: String) throws -> String? {
    try db.rows("SELECT value FROM meta WHERE key = ?", [.text(key)]).first?.first?.text
  }

  func setMeta(_ key: String, _ value: String) throws {
    try db.run("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", [.text(key), .text(value)])
  }

  func entry(_ id: String) throws -> Entry? {
    guard let body = try db.rows("SELECT body FROM entries WHERE id = ?", [.text(id)]).first?.first?.text
    else { return nil }
    return try JSONDecoder().decode(Entry.self, from: Data(body.utf8))
  }

  func putEntry(_ entry: Entry) throws {
    let body = String(decoding: try JSONEncoder().encode(entry), as: UTF8.self)
    try db.run(
      "INSERT OR REPLACE INTO entries (id, path, body) VALUES (?, ?, ?)",
      [.text(entry.version.id), .text(entry.path), .text(body)])
  }

  func heads(_ path: String) throws -> [String] {
    guard let ids = try db.rows("SELECT ids FROM heads WHERE path = ?", [.text(path)]).first?.first?.text
    else { return [] }
    return try JSONDecoder().decode([String].self, from: Data(ids.utf8))
  }

  func setHeads(_ path: String, _ heads: [String]) throws {
    let ids = String(decoding: try JSONEncoder().encode(heads), as: UTF8.self)
    try db.run("INSERT OR REPLACE INTO heads (path, ids) VALUES (?, ?)", [.text(path), .text(ids)])
  }

  func headPaths() throws -> [String] {
    try db.rows("SELECT path FROM heads").compactMap { $0.first?.text }
  }

  func pathsWithTagIDs(_ ids: Set<String>) throws -> [String] {
    let tags = String(decoding: try JSONEncoder().encode(ids), as: UTF8.self)
    return try db.rows(
      """
      SELECT h.path FROM heads h JOIN entries e ON e.id = json_extract(h.ids, '$[0]')
      WHERE json_array_length(h.ids) = 1 AND h.path LIKE '%.info/info.json'
        AND EXISTS (
          SELECT 1 FROM json_each(e.body, '$.tagRefs')
          WHERE json_extract(value, '$.id') IN (SELECT value FROM json_each(?))
        )
      """, [.text(tags)]).compactMap { $0.first?.text }
  }

  func conflictedPaths() throws -> [String] {
    try db.rows("SELECT path FROM heads WHERE json_array_length(ids) > 1").compactMap { $0.first?.text }
  }

  func cursor(_ device: String) throws -> Int {
    try db.rows("SELECT seq FROM cursors WHERE device = ?", [.text(device)]).first?.first?.integer ?? 0
  }

  func setCursor(_ device: String, _ seq: Int) throws {
    try db.run("INSERT OR REPLACE INTO cursors (device, seq) VALUES (?, ?)", [.text(device), .integer(seq)])
  }

  /// One `meta` row per path, so adding or clearing a path never rewrites the others. Its value is
  /// empty, or when the path last failed to be read, in milliseconds.
  private static let unindexedKey = "unindexed:"

  func unindexed() throws -> Set<String> {
    let rows = try db.rows("SELECT key FROM meta WHERE key >= 'unindexed:' AND key < 'unindexed;'")
    return Set(rows.compactMap { $0.first?.text?.dropFirst(Self.unindexedKey.count) }.map { String($0) })
  }

  func addUnindexed(_ paths: Set<String>) throws {
    guard !paths.isEmpty, try meta("indexed") == "1" else { return }
    try transaction {
      for path in paths {
        try db.run("INSERT OR IGNORE INTO meta (key, value) VALUES (?, '')", [.text(Self.unindexedKey + path)])
      }
    }
  }

  func markUnreadable(_ path: String) throws {
    try setMeta(Self.unindexedKey + path, String(Int(Date().timeIntervalSince1970 * 1000)))
  }

  func unreadable() throws -> [String] {
    let rows = try db.rows(
      "SELECT key FROM meta WHERE key >= 'unindexed:' AND key < 'unindexed;' AND value <> '' ORDER BY CAST(value AS INTEGER), key")
    return rows.compactMap { $0.first?.text?.dropFirst(Self.unindexedKey.count) }.map { String($0) }
  }

  func clearUnindexed(_ paths: Set<String>) throws {
    try transaction {
      for path in paths { try db.run("DELETE FROM meta WHERE key = ?", [.text(Self.unindexedKey + path)]) }
    }
  }

  func transaction<T>(_ run: () throws -> T) throws -> T { try db.transaction(run) }
}
