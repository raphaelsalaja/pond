import Foundation
import Testing

@testable import PondSync

/// Opens the `bucket-v1` Library as a plain folder, the way a Library in iCloud Drive is on a phone.
@Suite struct FolderTests {
  /// Writes every current file of `bucket-v1` into a new folder, as a computer keeps a Library.
  func libraryFolder() async throws -> URL {
    let bucket = vectorsFolder.appending(path: "bucket-v1")
    let password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String
    let store = DirectoryStore(root: bucket.appending(path: "objects"))
    let opened = try await RemoteLibrary.open(store, secret: password)
    let reader = LibraryReader(remote: store, keys: opened.keys, state: MemoryState())
    try await reader.pull()
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-folder-\(UUID().uuidString)")
    for path in try await reader.paths() {
      guard let data = try await reader.content(path) else { continue }
      let url = folder.appending(path: path)
      try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
      try data.write(to: url)
    }
    return folder
  }

  func open(_ folder: URL) async throws -> SyncedLibrary {
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(folder: folder, database: database)
    try await library.refresh()
    return library
  }

  func record(_ folder: URL, _ path: String) throws -> JSON? {
    JSON.parse(try Data(contentsOf: folder.appending(path: path)))
  }

  @Test func indexesEveryRecordInTheFolder() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    let records = try FileManager.default.contentsOfDirectory(atPath: folder.appending(path: "items").path())
      .filter { $0.hasSuffix(".info") && FileManager.default.fileExists(atPath: folder.appending(path: "items/\($0)/info.json").path()) }
    #expect(try await library.count() == records.count)
    #expect(try await library.pulledAt() != nil)
  }

  @Test func editsAreWrittenIntoTheFolder() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    let before = try #require(try record(folder, "items/s1.info/info.json"))
    try await library.edit(folder: "items/s1.info", [.title("Tidepool, Late"), .favorite(true)])

    let after = try #require(try record(folder, "items/s1.info/info.json"))
    #expect(after["title"] == .string("Tidepool, Late"))
    #expect(after["userData"]?["favorite"] == .bool(true))
    #expect(after["files"] == before["files"])
    #expect(try await library.search("late").map(\.folder) == ["items/s1.info"])
  }

  @Test func seesWhatAComputerChangedInTheFolder() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    var changed = try #require(try record(folder, "items/s1.info/info.json"))
    changed["title"] = .string("Heron at Dawn")
    try changed.encoded().write(to: folder.appending(path: "items/s1.info/info.json"))
    /// A file system's dates can be coarse, so the test makes the change plain.
    try FileManager.default.setAttributes(
      [.modificationDate: Date().addingTimeInterval(60)],
      ofItemAtPath: folder.appending(path: "items/s1.info/info.json").path())

    #expect(try await library.refresh() >= 1)
    #expect(try await library.search("heron").map(\.folder) == ["items/s1.info"])
  }

  @Test func requestsAreWrittenAsFilesAComputerCanRead() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    try await library.requestLink(URL(string: "https://example.com/heron")!)

    /// Waiting before the next refresh, as it is with a bucket.
    let pending = try await library.pendingRequests()
    #expect(pending.map(\.request.url) == ["https://example.com/heron"])
    let file = folder.appending(path: "\(SaveRequest.folder)/\(pending[0].id)/\(SaveRequest.file)")
    let request = try JSONDecoder().decode(SaveRequest.self, from: Data(contentsOf: file))
    #expect(request.kind == .link)
    #expect(FolderSource.isTracked("requests/\(pending[0].id)/request.json"))
    #expect(!FolderSource.isTracked("items/s1.info/original.bin"))
  }

  @Test func deleteForeverRemovesTheSavesFolder() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    let count = try await library.count()
    try await library.deleteForever(folder: "items/s1.info")

    #expect(!FileManager.default.fileExists(atPath: folder.appending(path: "items/s1.info").path()))
    #expect(FileManager.default.fileExists(atPath: folder.appending(path: "items").path()))
    #expect(try await library.count() == count - 1)
  }

  @Test func readsAFileAndNamesEachVersionApart() async throws {
    let folder = try await libraryFolder()
    let library = try await open(folder)
    let save = try #require(try await library.save(folder: "items/s1.info"))
    let file = SaveFile(kind: "original", path: "original.bin", size: 0)
    let entry = try #require(try await library.version(folder: save.folder, file: file))
    let data = try await library.fileData(entry)
    #expect(data == (try Data(contentsOf: folder.appending(path: "items/s1.info/\(file.path)"))))

    try Data([1, 2, 3]).write(to: folder.appending(path: "items/s1.info/\(file.path)"))
    let changed = try #require(try await library.version(folder: save.folder, file: file))
    #expect(changed.sha256 != entry.sha256)
  }

  @Test func placeholdersStandForTheFilesICloudHasntDownloaded() {
    #expect(FolderSource.realName(".info.json.icloud") == "info.json")
    #expect(FolderSource.realName("images/.photo.png.icloud") == "images/photo.png")
    #expect(FolderSource.realName("info.json") == "info.json")
    #expect(!FolderSource.isSafe("../outside.json"))
    #expect(!FolderSource.isSafe("/items/a.info/info.json"))
    #expect(FolderSource.isSafe("items/a.info/info.json"))
  }
}
