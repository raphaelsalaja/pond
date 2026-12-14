import Foundation
import Testing

@testable import PondSync

/// Reads `packages/sync/test-vectors/bucket-v1`, a Library the TypeScript engine synced, and
/// checks this implementation settles every path the way a new desktop device does.
@Suite struct FixtureTests {
  let folder = vectorsFolder.appending(path: "bucket-v1")
  let expected: [String: Any]

  init() throws { expected = try loadJSON(folder.appending(path: "expected.json")) }

  var store: DirectoryStore { DirectoryStore(root: folder.appending(path: "objects")) }

  func read(secret: String, kind: WrappedKey.Kind) async throws -> LibraryReader {
    let opened = try await RemoteLibrary.open(store, secret: secret, kind: kind)
    #expect(opened.manifest.libraryId == expected["libraryId"] as? String)
    let reader = LibraryReader(remote: store, keys: opened.keys, state: MemoryState())
    try await reader.pull()
    return reader
  }

  @Test func settlesEveryPathLikeTheDesktop() async throws {
    let reader = try await read(secret: expected["password"] as! String, kind: .password)
    let files = expected["files"] as! [String: [String: Any]]
    var seen: [String] = []
    for path in try await reader.paths() {
      let resolved = try await reader.resolve(path)
      if resolved == .deleted { continue }
      seen.append(path)
      let want = try #require(files[path], "unexpected \(path)")
      let bytes = try #require(try await reader.content(path))
      if let raw = want["json"] {
        let value = try JSONDecoder().decode(JSON.self, from: JSONSerialization.data(withJSONObject: raw))
        #expect(JSON.parse(bytes) == value, "\(path)")
      } else {
        #expect(Crypto.sha256(bytes) == want["sha256"] as? String, "\(path)")
      }
    }
    #expect(seen.sorted() == files.keys.sorted())
  }

  @Test func mergesTheRecordBothDevicesEdited() async throws {
    let reader = try await read(secret: expected["password"] as! String, kind: .password)
    guard case .merged(let record) = try await reader.resolve("items/s1.info/info.json") else {
      Issue.record("expected a merge")
      return
    }
    #expect(record["title"] == .string("Tidepool at Dusk"))
    #expect(record["tags"] == .array([.string("sea"), .string("blue")]))
    #expect(try await reader.deviceName(String(repeating: "b", count: 32)) == "Laptop")
  }

  @Test func opensWithTheRecoveryCode() async throws {
    let code = (expected["recoveryCode"] as! String).lowercased().replacingOccurrences(of: "-", with: " ")
    _ = try await read(secret: code, kind: .recovery)
  }

  @Test func refusesAWrongPassword() async throws {
    await #expect(throws: SyncError.wrongSecret) {
      _ = try await RemoteLibrary.open(store, secret: "not it")
    }
  }

  @Test func refusesANewerFormat() async throws {
    var manifest = try JSONSerialization.jsonObject(
      with: Data(contentsOf: folder.appending(path: "objects/v1/library.json"))) as! [String: Any]
    manifest["format"] = 2
    let memory = MemoryStore(objects: [
      RemoteKeys.manifest: try JSONSerialization.data(withJSONObject: manifest)
    ])
    await #expect(throws: SyncError.unsupportedFormat(2)) {
      _ = try await RemoteLibrary.open(memory, secret: "anything")
    }
  }

  /// A batch sealed again, as an old copy a versioned bucket kept would be, opens fine but no
  /// longer hashes to what the next batch names, so the reader refuses the device's log.
  @Test func refusesABatchPutBackFromAnOldCopy() async throws {
    let opened = try await RemoteLibrary.open(store, secret: expected["password"] as! String)
    let root = folder.appending(path: "objects")
    let paths = try FileManager.default.subpathsOfDirectory(atPath: root.path(percentEncoded: false))
    var objects: [String: Data] = [:]
    for path in paths {
      let url = root.appending(path: path)
      if !url.hasDirectoryPath, let data = try? Data(contentsOf: url) { objects[path] = data }
    }
    let device = String(repeating: "a", count: 32)
    let key = RemoteKeys.batch(device, 1)
    let plain = try Crypto.open(opened.keys.logSealKey, objects[key]!, context: key)
    objects[key] = try Crypto.seal(opened.keys.logSealKey, plain, context: key)
    objects.removeValue(forKey: RemoteKeys.snapshot(device))
    let memory = MemoryStore(objects: objects)
    let reader = LibraryReader(remote: memory, keys: opened.keys, state: MemoryState())
    await #expect(throws: SyncError.brokenLog(RemoteKeys.batch(device, 2))) {
      try await reader.pull()
    }
  }

  @Test func readsNothingNewTheSecondTime() async throws {
    let opened = try await RemoteLibrary.open(store, secret: expected["password"] as! String)
    let reader = LibraryReader(remote: store, keys: opened.keys, state: MemoryState())
    #expect(try await reader.pull().isEmpty == false)
    #expect(try await reader.pull().isEmpty)
  }
}

@Suite struct SyncedLibraryTests {
  let folder = vectorsFolder.appending(path: "bucket-v1")

  @Test func indexesSavesAndSearchesThem() async throws {
    let expected = try loadJSON(folder.appending(path: "expected.json"))
    let store = DirectoryStore(root: folder.appending(path: "objects"))
    let opened = try await RemoteLibrary.open(store, secret: expected["password"] as! String)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID()).db")
    defer { try? FileManager.default.removeItem(at: database) }
    let library = try SyncedLibrary(
      remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    #expect(try await library.refresh() == 3)
    #expect(try await library.count() == 2)
    #expect(try await library.recent().map(\.folder) == ["items/s1.info", "items/s3.info"])
    #expect(try await library.search("blu").map(\.title) == ["Tidepool at Dusk"])
    #expect(try await library.search("dusk tide").count == 1)
    #expect(try await library.search("dune").isEmpty)

    let save = try #require(try await library.save(folder: "items/s1.info"))
    let file = try #require(save.original)
    let entry = try #require(try await library.version(folder: save.folder, file: file))
    let data = try await library.fileData(entry)
    #expect(data.count == 40 * 1024)
    #expect(Crypto.sha256(data) == entry.sha256)

    let reopened = try SyncedLibrary(
      remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    #expect(try await reopened.refresh() == 0)
    #expect(try await reopened.count() == 2)
  }
}
