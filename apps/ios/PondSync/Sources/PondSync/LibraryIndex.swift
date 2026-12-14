import Foundation

/// The Library's index, read on its own SQLite connection. Its methods are synchronous and safe
/// from any thread, and never wait for `SyncedLibrary` to finish a refresh. Call them off the
/// main thread: a page of Saves decodes 300 records.
public final class LibraryIndex: @unchecked Sendable {
  private let db: Database
  private let index: SaveIndex
  /// The Library folder, for a Library read in place.
  private let folder: URL?

  init(database: URL, folder: URL?) throws {
    db = try Database(readingPath: database.path(percentEncoded: false))
    index = SaveIndex(reading: db)
    self.folder = folder
  }

  public func saves(_ query: SaveQuery, limit: Int, offset: Int = 0) throws -> [SaveSummary] {
    try index.saves(query, limit: limit, offset: offset)
  }

  public func count(_ query: SaveQuery) throws -> Int { try index.count(query) }
  public func count() throws -> Int { try index.count() }
  public func tags() throws -> [Facet] { try index.tags() }
  public func sites() throws -> [Facet] { try index.sites() }
  public func folderCounts() throws -> [String: Int] { try index.folderCounts() }
  public func save(folder: String) throws -> SaveSummary? { try index.save(folder: folder) }

  /// The name of the current version of a Save's file, without asking the source: the sha256 of a
  /// bucket entry, or a name made from a folder file's size and modified time. Nil when that takes
  /// more than a lookup, such as a conflict or a file iCloud hasn't downloaded; then ask
  /// `SyncedLibrary.version`.
  public func fileVersion(folder save: String, file: SaveFile) -> String? {
    let path = "\(save)/\(file.path)"
    if let folder {
      guard FolderSource.isSafe(path), let found = FolderSource.stat(folder.appending(path: path)) else {
        return nil
      }
      return FolderSource.versionName(path: path, mtime: found.mtime, size: found.size)
    }
    guard let ids = try? db.rows("SELECT ids FROM heads WHERE path = ?", [.text(path)]).first?.first?.text,
      let heads = try? JSONDecoder().decode([String].self, from: Data(ids.utf8)), !heads.isEmpty
    else { return nil }
    var shas = Set<String>()
    for id in heads {
      guard let body = try? db.rows("SELECT body FROM entries WHERE id = ?", [.text(id)]).first?.first?.text,
        let entry = try? JSONDecoder().decode(Entry.self, from: Data(body.utf8))
      else { return nil }
      if !entry.deleted { shas.insert(entry.sha256) }
    }
    return shas.count == 1 ? shas.first : nil
  }
}
