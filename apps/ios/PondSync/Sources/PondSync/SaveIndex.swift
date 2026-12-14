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
  public var mediaType: String?
  public var savedAt: Date?
  public var width: Double?
  public var height: Double?
  public var rating: Int?
  public var favorite: Bool
  public var coverIndex: Int
  public var files: [SaveFile]

  /// The file to show in the grid: the Thumbnail first, then the cover when it's an image.
  public var thumbnail: SaveFile? {
    if let thumbnail = files.first(where: { $0.kind == "thumbnail" }) { return thumbnail }
    let cover = files.indices.contains(coverIndex) ? files[coverIndex] : files.first
    guard let cover, Self.isImage(cover) else { return nil }
    return cover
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

/// Every Save's record, plus a full-text index over its words, in the phone's own SQLite file.
final class SaveIndex: @unchecked Sendable {
  private let db: Database

  init(_ db: Database) throws {
    self.db = db
    try db.execute(
      """
      CREATE TABLE IF NOT EXISTS saves (
        folder TEXT PRIMARY KEY,
        save_id TEXT NOT NULL,
        saved_at REAL,
        trashed INTEGER NOT NULL,
        record TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS saves_recent ON saves (trashed, saved_at DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS saves_text USING fts5(
        folder UNINDEXED, title, url, site, author, summary, tags, notes,
        tokenize = 'unicode61 remove_diacritics 2'
      );
      """)
  }

  /// Records and indexes a Save from its `info.json`. A Save in Trash is kept out of the grid and search.
  func put(folder: String, record: JSON) throws {
    let summary = Self.summary(folder: folder, record: record)
    let body = String(decoding: try JSONEncoder().encode(record), as: UTF8.self)
    let trashed = record["deletedAt"]?.string != nil
    try db.transaction {
      try db.run(
        "INSERT OR REPLACE INTO saves (folder, save_id, saved_at, trashed, record) VALUES (?, ?, ?, ?, ?)",
        [
          .text(folder), .text(summary.saveId),
          summary.savedAt.map { .real($0.timeIntervalSince1970) } ?? .null,
          .integer(trashed ? 1 : 0), .text(body),
        ])
      try db.run("DELETE FROM saves_text WHERE folder = ?", [.text(folder)])
      try db.run(
        "INSERT INTO saves_text (folder, title, url, site, author, summary, tags, notes) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        [
          .text(folder), .text(summary.title ?? ""), .text(summary.url), .text(summary.siteName ?? ""),
          .text(summary.author ?? ""), .text(summary.summary ?? ""),
          .text(summary.tags.joined(separator: " ")), .text(summary.notes ?? ""),
        ])
    }
  }

  func remove(folder: String) throws {
    try db.transaction {
      try db.run("DELETE FROM saves WHERE folder = ?", [.text(folder)])
      try db.run("DELETE FROM saves_text WHERE folder = ?", [.text(folder)])
    }
  }

  func count() throws -> Int {
    try db.rows("SELECT COUNT(*) FROM saves WHERE trashed = 0").first?.first?.integer ?? 0
  }

  /// Newest first, without Trash.
  func recent(limit: Int, offset: Int = 0) throws -> [SaveSummary] {
    try db.rows(
      "SELECT folder, record FROM saves WHERE trashed = 0 ORDER BY saved_at DESC, folder LIMIT ? OFFSET ?",
      [.integer(limit), .integer(offset)]
    ).compactMap(Self.decode)
  }

  /// Every word must match, each as a prefix, so results narrow as you type.
  func search(_ text: String, limit: Int) throws -> [SaveSummary] {
    let words = text.lowercased().split { !$0.isLetter && !$0.isNumber }
    guard !words.isEmpty else { return try recent(limit: limit) }
    let query = words.map { "\"\($0)\"*" }.joined(separator: " ")
    return try db.rows(
      """
      SELECT s.folder, s.record FROM saves_text t JOIN saves s ON s.folder = t.folder
      WHERE saves_text MATCH ? AND s.trashed = 0 ORDER BY bm25(saves_text), s.saved_at DESC LIMIT ?
      """,
      [.text(query), .integer(limit)]
    ).compactMap(Self.decode)
  }

  func save(folder: String) throws -> SaveSummary? {
    try db.rows("SELECT folder, record FROM saves WHERE folder = ?", [.text(folder)]).compactMap(Self.decode)
      .first
  }

  private static func decode(_ row: [Database.Value]) -> SaveSummary? {
    guard row.count == 2, let folder = row[0].text, let body = row[1].text,
      let record = JSON.parse(Data(body.utf8))
    else { return nil }
    return summary(folder: folder, record: record)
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
      mediaType: record["mediaType"]?.string,
      savedAt: (record["savedAt"]?.string ?? record["createdAt"]?.string).flatMap(parseDate),
      width: record["width"]?.number,
      height: record["height"]?.number,
      rating: userData?["rating"]?.number.map { Int($0) },
      favorite: userData?["favorite"]?.bool ?? false,
      coverIndex: Int(record["coverIndex"]?.number ?? 0),
      files: files)
  }

  private static func parseDate(_ text: String) -> Date? {
    let fractional = ISO8601DateFormatter()
    fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return fractional.date(from: text) ?? ISO8601DateFormatter().date(from: text)
  }
}
