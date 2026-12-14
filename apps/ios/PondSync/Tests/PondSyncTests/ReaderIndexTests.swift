import Foundation
import Testing

@testable import PondSync

/// The index read on its own connection, as the grid and thumbnails read it.
@Suite struct ReaderIndexTests {
  let bucket = vectorsFolder.appending(path: "bucket-v1")

  func openBucket() async throws -> (library: SyncedLibrary, database: URL) {
    let password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-reader-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    let store = DirectoryStore(root: folder)
    let opened = try await RemoteLibrary.open(store, secret: password)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await library.refresh()
    return (library, database)
  }

  @Test func readsTheSameSavesAsTheLibrary() async throws {
    let (library, _) = try await openBucket()
    let query = SaveQuery()
    let fromActor = try await library.saves(query, limit: 50)
    let fromReader = try library.reader.saves(query, limit: 50)
    #expect(fromReader.map(\.folder) == fromActor.map(\.folder))
    #expect(try library.reader.count() == (try await library.count()))
  }

  /// An index kept before versions were recorded reads as version 0, while the sync state
  /// beside it still says every record was indexed. Dropping it must lead to a full pass.
  @Test func rebuildsAnIndexFromBeforeVersionsWereKept() async throws {
    let password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-reader-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    let store = DirectoryStore(root: folder)
    let opened = try await RemoteLibrary.open(store, secret: password)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let first = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await first.refresh()
    let expected = try await first.count()
    #expect(expected > 0)

    let raw = try Database(path: database.path(percentEncoded: false))
    try raw.execute("PRAGMA user_version = 0")

    let reopened = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await reopened.refresh()
    #expect(try await reopened.count() == expected)
  }

  @Test func namesEachFileVersionAsTheSourceDoes() async throws {
    let (library, _) = try await openBucket()
    var checked = 0
    for save in try library.reader.saves(SaveQuery(), limit: 50) {
      for file in save.files {
        let slow = try await library.version(folder: save.folder, file: file)
        #expect(library.reader.fileVersion(folder: save.folder, file: file) == slow?.sha256)
        checked += 1
      }
    }
    #expect(checked > 0)
  }

  @Test func readsWhileTheWriterHoldsATransaction() async throws {
    let (library, database) = try await openBucket()
    let writer = try Database(path: database.path(percentEncoded: false))
    let before = try library.reader.count()
    try writer.transaction {
      try writer.run("DELETE FROM saves")
      /// The read connection still sees the last commit, without waiting.
      #expect((try? library.reader.count()) == before)
    }
    #expect(try library.reader.count() == 0)
  }

  @Test func namesFolderFilesBySizeAndTime() async throws {
    let folder = try await FolderTests().libraryFolder()
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(folder: folder, database: database)
    try await library.refresh()
    let save = try #require(try library.reader.saves(SaveQuery(), limit: 50).first { !$0.files.isEmpty })
    let file = save.files[0]
    let slow = try await library.version(folder: save.folder, file: file)
    #expect(library.reader.fileVersion(folder: save.folder, file: file) == slow?.sha256)
  }
}
