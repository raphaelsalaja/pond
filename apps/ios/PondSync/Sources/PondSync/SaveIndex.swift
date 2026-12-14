import Foundation

/// One file a Save lists in its `info.json`, relative to the Save's folder.
public struct SaveFile: Hashable, Sendable, Codable {
  public var kind: String
  public var path: String
  public var size: Int
  public var mimeType: String?
  public var width: Double?
  public var height: Double?
}

/// What the phone shows of a Save, read from its `info.json`.
public struct SaveSummary: Hashable, Sendable, Identifiable {
  /// `items/<id>.info`, the Save's folder in the Library.
  public var folder: String
  public var id: String { folder }
  public var saveId: String
  public var title: String?
  public var url: String
  public var siteName: String?
  public var author: String?
  public var summary: String?
  public var notes: String?
  public var tags: [String]
  public var folderIds: [String]
  public var mediaType: String?
  public var savedAt: Date?
  public var deletedAt: Date?
  public var width: Double?
  public var height: Double?
  public var rating: Int?
  public var favorite: Bool
  public var coverIndex: Int
  public var files: [SaveFile]

  public var trashed: Bool { deletedAt != nil }

  /// The file to show in the grid: the Thumbnail first, then the cover when it's an image.
  public var thumbnail: SaveFile? {
    if let thumbnail = files.first(where: { $0.kind == "thumbnail" }) { return thumbnail }
    let cover = files.indices.contains(coverIndex) ? files[coverIndex] : files.first
    guard let cover, Self.isImage(cover) else { return nil }
    return cover
  }

  /// The images and videos a Save holds, in order, without thumbnails.
  public var media: [SaveFile] {
    files.filter { $0.kind != "thumbnail" && (Self.isImage($0) || Self.isVideo($0)) }
  }

  /// The file a Save opens to: the cover, or the first file.
  public var original: SaveFile? {
    let media = files.filter { $0.kind != "thumbnail" }
    return media.indices.contains(coverIndex) ? media[coverIndex] : media.first
  }

  public static func isImage(_ file: SaveFile) -> Bool {
    if let mime = file.mimeType { return mime.hasPrefix("image/") }
    let lower = file.path.lowercased()
    return ["png", "jpg", "jpeg", "webp", "gif", "heic", "avif", "tiff"].contains {
      lower.hasSuffix(".\($0)")
    }
  }

  public static func isVideo(_ file: SaveFile) -> Bool {
    if let mime = file.mimeType { return mime.hasPrefix("video/") }
    let lower = file.path.lowercased()
    return ["mp4", "mov", "m4v", "webm"].contains { lower.hasSuffix(".\($0)") }
  }
}

/// Which Saves a list shows, and in what order.
public struct SaveQuery: Hashable, Sendable {
  public enum Scope: Hashable, Sendable {
    case all
    case favorites
    /// Saves in no folder: the desktop's Uncategorized.
    case unsorted
    /// Saves with no tags.
    case untagged
    /// Saves added in the last seven days, as the desktop's Recently Added.
    case recentlyAdded
    case folder(String)
    case tag(String)
    case site(String)
    case trash
  }

  public enum Kind: String, Hashable, Sendable, CaseIterable {
    case any, images, videos, links, other
  }

  public enum Sort: String, Hashable, Sendable, CaseIterable {
    case newest, oldest, title, rating
  }

  public var scope: Scope
  public var kind: Kind
  public var sort: Sort
  public var text: String

  public init(scope: Scope = .all, kind: Kind = .any, sort: Sort = .newest, text: String = "") {
    self.scope = scope
    self.kind = kind
    self.sort = sort
    self.text = text
  }
}

/// A tag or a site, with how many Saves outside Trash have it.
public struct Facet: Hashable, Sendable, Identifiable {
  public var name: String
  public var count: Int
  public var id: String { name }
}

/// Every Save's record, plus a full-text index over its words, in the phone's own SQLite file.
final class SaveIndex: @unchecked Sendable {
  private let db: Database
  /// Raised when the tables change shape. An older index is dropped, and the caller indexes every record again.
  /// 4 heals phones whose index was emptied without a full refresh while it was 3.
  static let version = 4
  private(set) var rebuilt = false

  /// Reads an index another connection keeps. It never creates or changes tables.
  init(reading db: Database) {
    self.db = db
  }

  init(_ db: Database) throws {
    self.db = db
    let current = try db.rows("PRAGMA user_version").first?.first?.integer ?? 0
    if current != Self.version {
      try db.execute(
        """
        DROP TABLE IF EXISTS saves;
        DROP TABLE IF EXISTS saves_text;
        DROP TABLE IF EXISTS save_tags;
        DROP TABLE IF EXISTS save_folders;
        DROP TABLE IF EXISTS save_extra;
        PRAGMA user_version = \(Self.version);
        """)
      // An index from before versions were kept reads as 0 but still holds records, and the
      // sync state beside it still says they were indexed, so every drop asks for a full pass.
      rebuilt = true
    }
    try db.execute(
      """
      CREATE TABLE IF NOT EXISTS saves (
        folder TEXT PRIMARY KEY,
        save_id TEXT NOT NULL,
        saved_at REAL,
        trashed INTEGER NOT NULL,
        deleted_at REAL,
        favorite INTEGER NOT NULL,
        rating INTEGER NOT NULL,
        kind TEXT NOT NULL,
        site TEXT,
        title TEXT,
        record TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS saves_recent ON saves (trashed, saved_at DESC);
      CREATE TABLE IF NOT EXISTS save_tags (folder TEXT NOT NULL, tag TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS save_tags_tag ON save_tags (tag);
      CREATE INDEX IF NOT EXISTS save_tags_folder ON save_tags (folder);
      CREATE TABLE IF NOT EXISTS save_folders (folder TEXT NOT NULL, folder_id TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS save_folders_id ON save_folders (folder_id);
      CREATE INDEX IF NOT EXISTS save_folders_folder ON save_folders (folder);
      CREATE TABLE IF NOT EXISTS save_extra (folder TEXT PRIMARY KEY, synced TEXT, local TEXT);
      CREATE VIRTUAL TABLE IF NOT EXISTS saves_text USING fts5(
        folder UNINDEXED, title, url, site, author, summary, tags, notes, extra,
        tokenize = 'unicode61 remove_diacritics 2'
      );
      """)
  }

  /// Records and indexes a Save from its `info.json`, with any extra text already known for it.
  func put(folder: String, record: JSON) throws {
    let summary = Self.summary(folder: folder, record: record)
    let body = String(decoding: try JSONEncoder().encode(record), as: UTF8.self)
    try db.transaction {
      let kept = try extraText(folder)
      try db.run(
        """
        INSERT OR REPLACE INTO saves
          (folder, save_id, saved_at, trashed, deleted_at, favorite, rating, kind, site, title, record)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        [
          .text(folder), .text(summary.saveId),
          summary.savedAt.map { .real($0.timeIntervalSince1970) } ?? .null,
          .integer(summary.trashed ? 1 : 0),
          summary.deletedAt.map { .real($0.timeIntervalSince1970) } ?? .null,
          .integer(summary.favorite ? 1 : 0), .integer(summary.rating ?? 0),
          .text(Self.kind(summary).rawValue),
          Self.site(summary).map { .text($0) } ?? .null,
          (summary.title?.isEmpty == false ? summary.title : nil).map { .text($0) } ?? .null,
          .text(body),
        ])
      try db.run("DELETE FROM save_tags WHERE folder = ?", [.text(folder)])
      for tag in Set(summary.tags) {
        try db.run("INSERT INTO save_tags (folder, tag) VALUES (?, ?)", [.text(folder), .text(tag)])
      }
      try db.run("DELETE FROM save_folders WHERE folder = ?", [.text(folder)])
      for id in Set(summary.folderIds) {
        try db.run("INSERT INTO save_folders (folder, folder_id) VALUES (?, ?)", [.text(folder), .text(id)])
      }
      try db.run("DELETE FROM saves_text WHERE folder = ?", [.text(folder)])
      try db.run(
        "INSERT INTO saves_text (folder, title, url, site, author, summary, tags, notes, extra) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
        [
          .text(folder), .text(summary.title ?? ""), .text(summary.url), .text(summary.siteName ?? ""),
          .text(summary.author ?? ""), .text(summary.summary ?? ""),
          .text(summary.tags.joined(separator: " ")), .text(summary.notes ?? ""), .text(kept),
        ])
    }
  }

  /// Sets more text to search for a Save: `synced` from the desktop's captions and recognized text,
  /// `local` from text this phone read in an image. Either may arrive before the Save's record.
  func setExtra(folder: String, synced: String? = nil, local: String? = nil) throws {
    try db.transaction {
      let row = try db.rows("SELECT synced, local FROM save_extra WHERE folder = ?", [.text(folder)]).first
      let newSynced = synced ?? row?[0].text
      let newLocal = local ?? row?[1].text
      try db.run(
        "INSERT OR REPLACE INTO save_extra (folder, synced, local) VALUES (?, ?, ?)",
        [.text(folder), newSynced.map { .text($0) } ?? .null, newLocal.map { .text($0) } ?? .null])
      try db.run("UPDATE saves_text SET extra = ? WHERE folder = ?", [.text(try extraText(folder)), .text(folder)])
    }
  }

  /// Text this phone read in a Save's image, if any.
  func localText(folder: String) throws -> String? {
    try db.rows("SELECT local FROM save_extra WHERE folder = ?", [.text(folder)]).first?.first?.text
  }

  private func extraText(_ folder: String) throws -> String {
    guard let row = try db.rows("SELECT synced, local FROM save_extra WHERE folder = ?", [.text(folder)]).first
    else { return "" }
    return [row[0].text, row[1].text].compactMap { $0 }.joined(separator: "\n")
  }

  /// The searchable words in an `enrichment.json` the desktop wrote: captions, recognized text,
  /// transcripts and suggested tags.
  static func enrichmentText(_ doc: JSON) -> String {
    let data = doc["data"]
    var parts: [String] = []
    for key in ["caption", "ocrText", "transcript"] {
      if let text = data?[key]?.string, !text.isEmpty { parts.append(text) }
    }
    for key in ["aesthetic", "suggestedTags"] {
      parts += (data?[key]?.array ?? []).compactMap(\.string)
    }
    return parts.joined(separator: "\n")
  }

  func remove(folder: String) throws {
    try db.transaction {
      try db.run("DELETE FROM saves WHERE folder = ?", [.text(folder)])
      try db.run("DELETE FROM saves_text WHERE folder = ?", [.text(folder)])
      try db.run("DELETE FROM save_tags WHERE folder = ?", [.text(folder)])
      try db.run("DELETE FROM save_folders WHERE folder = ?", [.text(folder)])
      try db.run("DELETE FROM save_extra WHERE folder = ?", [.text(folder)])
    }
  }

  func count() throws -> Int {
    try db.rows("SELECT COUNT(*) FROM saves WHERE trashed = 0").first?.first?.integer ?? 0
  }

  /// Newest first, without Trash.
  func recent(limit: Int, offset: Int = 0) throws -> [SaveSummary] {
    try saves(SaveQuery(), limit: limit, offset: offset)
  }

  func search(_ text: String, limit: Int) throws -> [SaveSummary] {
    try saves(SaveQuery(text: text), limit: limit, offset: 0)
  }

  /// The Saves a query picks. With text, every word must match, each as a prefix, best matches first.
  func saves(_ query: SaveQuery, limit: Int, offset: Int) throws -> [SaveSummary] {
    var clauses: [String] = []
    var values: [Database.Value] = []
    var from = "saves s"
    let words = query.text.lowercased().split { !$0.isLetter && !$0.isNumber }
    if !words.isEmpty {
      from = "saves_text t JOIN saves s ON s.folder = t.folder"
      clauses.append("saves_text MATCH ?")
      values.append(.text(words.map { "\"\($0)\"*" }.joined(separator: " ")))
    }
    clauses.append(query.scope == .trash ? "s.trashed = 1" : "s.trashed = 0")
    Self.filter(query.scope, &clauses, &values)
    if query.kind != .any {
      clauses.append("s.kind = ?")
      values.append(.text(query.kind.rawValue))
    }
    let order: String
    if !words.isEmpty && query.sort == .newest {
      order = "bm25(saves_text), s.saved_at DESC"
    } else {
      switch query.sort {
      case .newest:
        order = query.scope == .trash ? "s.deleted_at DESC, s.folder" : "s.saved_at DESC, s.folder"
      case .oldest: order = "s.saved_at ASC, s.folder"
      case .title: order = "s.title IS NULL, s.title COLLATE NOCASE ASC, s.saved_at DESC"
      case .rating: order = "s.rating DESC, s.saved_at DESC"
      }
    }
    values.append(.integer(limit))
    values.append(.integer(offset))
    return try db.rows(
      "SELECT s.folder, s.record FROM \(from) WHERE \(clauses.joined(separator: " AND ")) ORDER BY \(order) LIMIT ? OFFSET ?",
      values
    ).compactMap(Self.decode)
  }

  /// How long a Save stays in Recently Added, the same window as the desktop's.
  public static let recentlyAddedWindow: TimeInterval = 7 * 24 * 60 * 60

  /// Adds the SQL that narrows Saves to `scope`, beside the Trash clause.
  private static func filter(_ scope: SaveQuery.Scope, _ clauses: inout [String], _ values: inout [Database.Value]) {
    switch scope {
    case .all, .trash: break
    case .favorites: clauses.append("s.favorite = 1")
    case .unsorted: clauses.append("NOT EXISTS (SELECT 1 FROM save_folders f WHERE f.folder = s.folder)")
    case .untagged: clauses.append("NOT EXISTS (SELECT 1 FROM save_tags g WHERE g.folder = s.folder)")
    case .recentlyAdded:
      clauses.append("s.saved_at >= ?")
      values.append(.real(Date().timeIntervalSince1970 - recentlyAddedWindow))
    case .folder(let id):
      clauses.append("EXISTS (SELECT 1 FROM save_folders f WHERE f.folder = s.folder AND f.folder_id = ?)")
      values.append(.text(id))
    case .tag(let tag):
      clauses.append("EXISTS (SELECT 1 FROM save_tags g WHERE g.folder = s.folder AND g.tag = ?)")
      values.append(.text(tag))
    case .site(let site):
      clauses.append("s.site = ?")
      values.append(.text(site))
    }
  }

  /// How many Saves a query picks, ignoring its text.
  func count(_ query: SaveQuery) throws -> Int {
    var plain = query
    plain.text = ""
    var clauses = [query.scope == .trash ? "s.trashed = 1" : "s.trashed = 0"]
    var values: [Database.Value] = []
    Self.filter(plain.scope, &clauses, &values)
    if plain.kind != .any {
      clauses.append("s.kind = ?")
      values.append(.text(plain.kind.rawValue))
    }
    return try db.rows(
      "SELECT COUNT(*) FROM saves s WHERE \(clauses.joined(separator: " AND "))", values
    ).first?.first?.integer ?? 0
  }

  /// Every tag outside Trash, most used first.
  func tags() throws -> [Facet] {
    try db.rows(
      """
      SELECT g.tag, COUNT(*) FROM save_tags g JOIN saves s ON s.folder = g.folder
      WHERE s.trashed = 0 GROUP BY g.tag ORDER BY COUNT(*) DESC, g.tag COLLATE NOCASE
      """
    ).compactMap { row in
      guard let name = row.first?.text, let count = row.last?.integer else { return nil }
      return Facet(name: name, count: count)
    }
  }

  /// Every site outside Trash, most used first.
  func sites() throws -> [Facet] {
    try db.rows(
      """
      SELECT site, COUNT(*) FROM saves WHERE trashed = 0 AND site IS NOT NULL
      GROUP BY site ORDER BY COUNT(*) DESC, site COLLATE NOCASE
      """
    ).compactMap { row in
      guard let name = row.first?.text, let count = row.last?.integer else { return nil }
      return Facet(name: name, count: count)
    }
  }

  /// How many Saves outside Trash each folder holds, by folder id.
  func folderCounts() throws -> [String: Int] {
    var out: [String: Int] = [:]
    for row in try db.rows(
      """
      SELECT f.folder_id, COUNT(*) FROM save_folders f JOIN saves s ON s.folder = f.folder
      WHERE s.trashed = 0 GROUP BY f.folder_id
      """
    ) {
      if let id = row.first?.text, let count = row.last?.integer { out[id] = count }
    }
    return out
  }

  func save(folder: String) throws -> SaveSummary? {
    try db.rows("SELECT folder, record FROM saves WHERE folder = ?", [.text(folder)]).compactMap(Self.decode)
      .first
  }

  /// The stored record, exactly as indexed.
  func record(folder: String) throws -> JSON? {
    guard let body = try db.rows("SELECT record FROM saves WHERE folder = ?", [.text(folder)]).first?.first?.text
    else { return nil }
    return JSON.parse(Data(body.utf8))
  }

  private static func decode(_ row: [Database.Value]) -> SaveSummary? {
    guard row.count == 2, let folder = row[0].text, let body = row[1].text,
      let record = JSON.parse(Data(body.utf8))
    else { return nil }
    return summary(folder: folder, record: record)
  }

  /// What the Kind filter matches: products count as links, and notes or files as other.
  static func kind(_ save: SaveSummary) -> SaveQuery.Kind {
    switch save.mediaType {
    case "image": .images
    case "video": .videos
    case "link", "product": .links
    case nil:
      if let original = save.original {
        SaveSummary.isVideo(original) ? .videos : SaveSummary.isImage(original) ? .images : .other
      } else {
        save.url.hasPrefix("http") ? .links : .other
      }
    default: .other
    }
  }

  /// The site name, or the link's host without `www.`.
  static func site(_ save: SaveSummary) -> String? {
    if let name = save.siteName?.trimmingCharacters(in: .whitespaces), !name.isEmpty { return name }
    guard let host = URL(string: save.url)?.host(), save.url.hasPrefix("http") else { return nil }
    return host.hasPrefix("www.") ? String(host.dropFirst(4)) : host
  }

  static func summary(folder: String, record: JSON) -> SaveSummary {
    let files = (record["files"]?.array ?? []).compactMap { file -> SaveFile? in
      guard let path = file["path"]?.string, !path.isEmpty else { return nil }
      return SaveFile(
        kind: file["kind"]?.string ?? "other", path: path, size: Int(file["size"]?.number ?? 0),
        mimeType: file["mimeType"]?.string, width: file["width"]?.number, height: file["height"]?.number)
    }
    let userData = record["userData"]
    return SaveSummary(
      folder: folder,
      saveId: record["id"]?.string ?? folder,
      title: record["title"]?.string,
      url: record["url"]?.string ?? "",
      siteName: record["siteName"]?.string,
      author: record["author"]?.string,
      summary: record["description"]?.string,
      notes: record["notes"]?.string,
      tags: (record["tags"]?.array ?? []).compactMap(\.string),
      folderIds: (record["folderIds"]?.array ?? []).compactMap(\.string),
      mediaType: record["mediaType"]?.string,
      savedAt: (record["savedAt"]?.string ?? record["createdAt"]?.string).flatMap(parseDate),
      deletedAt: record["deletedAt"]?.string.flatMap(parseDate),
      width: record["width"]?.number,
      height: record["height"]?.number,
      rating: userData?["rating"]?.number.map { Int($0) },
      favorite: userData?["favorite"]?.bool ?? false,
      coverIndex: Int(record["coverIndex"]?.number ?? 0),
      files: files)
  }

  static func parseDate(_ text: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fractional.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
}
