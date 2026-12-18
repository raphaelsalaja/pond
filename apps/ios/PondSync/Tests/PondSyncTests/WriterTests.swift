import Foundation
import Testing

@testable import PondSync

/// A `RemoteStore` that records every key written, over another store.
final class CountingStore: RemoteStore, @unchecked Sendable {
  let base: RemoteStore
  private let lock = NSLock()
  private var written: [String] = []

  init(_ base: RemoteStore) { self.base = base }

  var puts: [String] { lock.withLock { written } }

  func get(_ key: String) async throws -> Data? { try await base.get(key) }
  func exists(_ key: String) async throws -> Bool { try await base.exists(key) }
  func listFolders(_ prefix: String) async throws -> [String] { try await base.listFolders(prefix) }
  func put(_ key: String, _ body: Data) async throws {
    lock.withLock { written.append(key) }
    try await base.put(key, body)
  }
}

/// A `RemoteStore` whose next write to a head lands and then throws, as when the reply is lost.
final class LostReplyStore: RemoteStore, @unchecked Sendable {
  let base: RemoteStore
  private let lock = NSLock()
  private var armed = false

  init(_ base: RemoteStore) { self.base = base }

  func loseNextHeadReply() { lock.withLock { armed = true } }

  func get(_ key: String) async throws -> Data? { try await base.get(key) }
  func exists(_ key: String) async throws -> Bool { try await base.exists(key) }
  func listFolders(_ prefix: String) async throws -> [String] { try await base.listFolders(prefix) }
  func put(_ key: String, _ body: Data) async throws {
    try await base.put(key, body)
    let lose = lock.withLock {
      defer { if key.hasSuffix("/head") { armed = false } }
      return armed && key.hasSuffix("/head")
    }
    if lose { throw SyncError.unreachable("reply lost") }
  }
}

/// Writes as the phone does, on a copy of `bucket-v1`, then reads the result back as a new device would.
@Suite struct WriterTests {
  let bucket = vectorsFolder.appending(path: "bucket-v1")
  let expected: [String: Any]

  init() throws { expected = try loadJSON(bucket.appending(path: "expected.json")) }

  /// A writable copy of the fixture bucket, so the tests never change the checked-in one.
  func copy() throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-writer-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    return folder
  }

  func open(_ store: RemoteStore) async throws -> LibraryKeys {
    try await RemoteLibrary.open(store, secret: expected["password"] as! String, kind: .password).keys
  }

  func file(_ data: Data, _ name: String = "file") throws -> URL {
    let folder = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    let url = folder.appending(path: name)
    try data.write(to: url)
    return url
  }

  /// A new device's view of the bucket.
  func fresh(_ store: RemoteStore, _ keys: LibraryKeys) async throws -> LibraryReader {
    let reader = LibraryReader(remote: store, keys: keys, state: MemoryState())
    try await reader.pull()
    return reader
  }

  @Test func anotherDeviceReadsWhatThePhoneWrote() async throws {
    let store = DirectoryStore(root: try copy())
    let keys = try await open(store)
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    let small = Data("hello".utf8)
    let large = Data((0..<(5 * 1024 * 1024)).map { UInt8(truncatingIfNeeded: $0 &* 31) })
    try await writer.commit([
      .write(path: "requests/r1/a.txt", file: try file(small)),
      .write(path: "requests/r1/b.bin", file: try file(large)),
    ])

    let reader = try await fresh(store, keys)
    #expect(try await reader.content("requests/r1/a.txt") == small)
    #expect(try await reader.content("requests/r1/b.bin") == large)
    #expect(try await reader.deviceName(writer.device) == "iPhone")
    /// The fixture's own Saves are still there.
    #expect(try await reader.paths().contains("items/s1.info/info.json"))
  }

  @Test func writesReferencesFromTheCatalogInTheSameBatch() async throws {
    let store = MemoryStore()
    let keys = LibraryKeys(libraryKey: Data(repeating: 1, count: 32))
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    let original = try file(Data(#"""
      {"tags":[{"id":"t1","name":"sea"},{"id":"t2","name":"lake"}]}
      """#.utf8))
    try await writer.commit([.write(path: "tags.json", file: original)])

    let catalog = try file(Data(#"""
      {"tags":[{"id":"t1","name":"Ocean"},{"id":"t2","name":"pond"},{"id":"t3","name":"lake"}]}
      """#.utf8))
    let save = try file(Data(#"{"tags":["dusk","ocean"]}"#.utf8))
    try await writer.commit([
      .write(path: "trash/s1.info/info.json", file: save),
      .write(path: "tags.json", file: catalog),
      .write(path: "requests/r1/info.json", file: save),
    ])

    let key = RemoteKeys.batch(writer.device, 2)
    let box = try #require(try await store.get(key))
    let data = try Crypto.open(keys.logSealKey, box, context: key)
    let entries = try #require(JSON.parse(data)?["entries"]?.array)
    let saved = try #require(entries.first { $0["path"] == .string("trash/s1.info/info.json") })
    #expect(saved["tagRefs"] == .array([.null, .object(["id": .string("t1"), "name": .string("Ocean")])]))
    let tags = try #require(entries.first { $0["path"] == .string("tags.json") })
    #expect(tags["tagRenames"] == .array([
      .object(["id": .string("t1"), "from": .string("sea"), "to": .string("Ocean")])
    ]))
    let request = try #require(entries.first { $0["path"] == .string("requests/r1/info.json") })
    #expect(request["tagRefs"] == nil)
  }

  @Test func anAmbiguousCatalogDoesNotAssignAnIDByGuessing() async throws {
    let store = MemoryStore()
    let keys = LibraryKeys(libraryKey: Data(repeating: 1, count: 32))
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    let catalog = try file(Data(#"{"tags":[{"id":"t1","name":"Sea"},{"id":"t2","name":"sea"}]}"#.utf8))
    let path = "items/s1.info/info.json"
    let save = try file(Data(#"{"tags":["sea","SEA"]}"#.utf8))
    try await writer.commit([.write(path: "tags.json", file: catalog), .write(path: path, file: save)])
    let reader = try await fresh(store, keys)
    guard case .entry(let entry) = try await reader.resolve(path) else {
      Issue.record("Expected the original Save")
      return
    }
    #expect(entry.tagRefs?.map { $0?.id } == ["t2", nil])
    #expect(try await reader.content(path) == Data(contentsOf: save))
  }

  @Test func sendsAChunkTheBucketHasOnlyOnce() async throws {
    let store = CountingStore(DirectoryStore(root: try copy()))
    let keys = try await open(store)
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    let large = try file(Data(repeating: 7, count: 20 * 1024))
    try await writer.commit([.write(path: "requests/r1/a.bin", file: large)])
    try await writer.commit([.write(path: "requests/r2/a.bin", file: large)])
    #expect(store.puts.filter { $0.hasPrefix("v1/objects/") }.count == 1)
    #expect(store.puts.filter { $0.contains("/log/") }.count == 2)
  }

  @Test func aDeletionIsBuiltOnTheVersionItReplaces() async throws {
    let store = DirectoryStore(root: try copy())
    let keys = try await open(store)
    let state = MemoryState()
    let writer = try LibraryWriter(remote: store, keys: keys, state: state, deviceName: "iPhone")
    try await writer.commit([.write(path: "requests/r1/request.json", file: try file(Data("{}".utf8)))])
    try await writer.commit([.delete(path: "requests/r1/request.json")])
    let reader = try await fresh(store, keys)
    #expect(try await reader.resolve("requests/r1/request.json") == .deleted)
  }

  @Test func picksUpAfterAQuitBetweenHeadAndRecord() async throws {
    let store = DirectoryStore(root: try copy())
    let keys = try await open(store)
    let first = MemoryState()
    let writer = try LibraryWriter(remote: store, keys: keys, state: first, deviceName: "iPhone")
    try await writer.commit([.write(path: "requests/r1/a.txt", file: try file(Data("one".utf8)))])

    /// The same device, having lost what it recorded: only its id survived.
    let second = MemoryState()
    second.setMeta("writer:device", writer.device)
    let again = try LibraryWriter(remote: store, keys: keys, state: second, deviceName: "iPhone")
    try await again.commit([.write(path: "requests/r2/a.txt", file: try file(Data("two".utf8)))])

    #expect(try await store.exists(RemoteKeys.batch(writer.device, 2)))
    let reader = try await fresh(store, keys)
    #expect(try await reader.content("requests/r1/a.txt") == Data("one".utf8))
    #expect(try await reader.content("requests/r2/a.txt") == Data("two".utf8))
  }

  /// A head that reached the bucket counts, even though the write reported failure: the next
  /// commit must not write that seq again, or devices that already read it would never see the new one.
  @Test func neverReusesASeqWhoseHeadLandedButFailed() async throws {
    let store = LostReplyStore(DirectoryStore(root: try copy()))
    let keys = try await open(store)
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    try await writer.commit([.write(path: "requests/r1/a.txt", file: try file(Data("one".utf8)))])

    store.loseNextHeadReply()
    await #expect(throws: SyncError.unreachable("reply lost")) {
      try await writer.commit([.write(path: "requests/r2/a.txt", file: try file(Data("two".utf8)))])
    }
    let early = try await fresh(store, keys)
    #expect(try await early.content("requests/r2/a.txt") == Data("two".utf8))

    try await writer.commit([.write(path: "requests/r3/a.txt", file: try file(Data("three".utf8)))])
    #expect(try await store.exists(RemoteKeys.batch(writer.device, 3)))
    let reader = try await fresh(store, keys)
    for (name, text) in [("r1", "one"), ("r2", "two"), ("r3", "three")] {
      #expect(try await reader.content("requests/\(name)/a.txt") == Data(text.utf8))
    }
  }

  @Test func refusesAPathOutsideTheLibrary() async throws {
    let store = DirectoryStore(root: try copy())
    let keys = try await open(store)
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    await #expect(throws: SyncError.self) {
      try await writer.commit([.write(path: "../escape", file: try file(Data()))])
    }
    #expect(try await store.listFolders(RemoteKeys.devices).contains(writer.device) == false)
  }

  @Test func syncedLibrarySendsRequestsAndListsThemUntilAComputerTakesThem() async throws {
    let store = DirectoryStore(root: try copy())
    let opened = try await RemoteLibrary.open(store, secret: expected["password"] as! String, kind: .password)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await library.refresh()
    let saves = try await library.count()

    try await library.requestLink(URL(string: "https://example.com/post")!)
    try await library.requestFiles([try file(Data("jpeg".utf8), "IMG_0001.jpg")])
    try await library.refresh()
    let pending = try await library.pendingRequests()
    #expect(pending.count == 2)
    #expect(Set(pending.map(\.request.kind)) == [.link, .files])
    #expect(pending.first { $0.request.kind == .files }?.request.files == ["IMG_0001.jpg"])
    /// Requests are not Saves.
    #expect(try await library.count() == saves)

    /// A computer takes the link request: it deletes the folder as another device.
    let link = try #require(pending.first { $0.request.kind == .link })
    let state = MemoryState()
    let taker = try LibraryWriter(remote: store, keys: opened.keys, state: state, deviceName: "Studio")
    /// The taker has to know the current version to delete it, as a synced computer would.
    let seen = LibraryReader(remote: store, keys: opened.keys, state: state)
    try await seen.pull()
    try await taker.commit([.delete(path: "requests/\(link.id)/request.json")])

    try await library.refresh()
    #expect(try await library.pendingRequests().map(\.id) == pending.filter { $0.id != link.id }.map(\.id))
  }

  @Test func plainNamesAreSafeAndUnique() {
    #expect(SaveRequest.plainNames(["a.jpg", "a.jpg", ".hidden", "x/y.png", "request.json", ""])
      == ["a.jpg", "a 2.jpg", "hidden", "x-y.png", "request 2.json", "file-6"])
  }

  /// With `POND_SYNC_WRITE_VECTORS=1`, writes `phone-v1`: what a phone adds to `bucket-v1`,
  /// which `packages/sync/src/fixture.test.ts` reads with the TypeScript engine.
  @Test(.enabled(if: ProcessInfo.processInfo.environment["POND_SYNC_WRITE_VECTORS"] == "1"))
  func writesThePhoneFixture() async throws {
    let base = try copy()
    let before = Set(try FileManager.default.subpathsOfDirectory(atPath: base.path(percentEncoded: false)))
    let store = DirectoryStore(root: base)
    let keys = try await open(store)
    let writer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "iPhone")
    let note = Data("A note from the phone.\n".utf8)
    let photo = Data((0..<(40 * 1024)).map { UInt8(truncatingIfNeeded: $0 &* 13) })
    let request = Data(#"{"createdAt":"2026-12-14T03:00:00.000Z","deviceName":"iPhone","files":["IMG_0001.jpg","note.txt"],"kind":"files"}"#.utf8)
    try await writer.commit([
      .write(path: "requests/phone1/IMG_0001.jpg", file: try file(photo)),
      .write(path: "requests/phone1/note.txt", file: try file(note)),
      .write(path: "requests/phone1/request.json", file: try file(request)),
    ])

    let out = vectorsFolder.appending(path: "phone-v1")
    try? FileManager.default.removeItem(at: out)
    for path in try FileManager.default.subpathsOfDirectory(atPath: base.path(percentEncoded: false)).sorted()
    where !before.contains(path) {
      let source = base.appending(path: path)
      var isFolder: ObjCBool = false
      FileManager.default.fileExists(atPath: source.path(percentEncoded: false), isDirectory: &isFolder)
      if isFolder.boolValue { continue }
      let target = out.appending(path: "objects/\(path)")
      try FileManager.default.createDirectory(at: target.deletingLastPathComponent(), withIntermediateDirectories: true)
      try FileManager.default.copyItem(at: source, to: target)
    }
    let files = [
      "requests/phone1/IMG_0001.jpg": Crypto.sha256(photo),
      "requests/phone1/note.txt": Crypto.sha256(note),
      "requests/phone1/request.json": Crypto.sha256(request),
    ]
    let json = try JSONSerialization.data(
      withJSONObject: ["device": writer.device, "deviceName": "iPhone", "files": files],
      options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes])
    /// Written the way the repo's formatter writes JSON, `"key": value`.
    let text = String(decoding: json, as: UTF8.self).replacingOccurrences(of: "\" : ", with: "\": ")
    try Data((text + "\n").utf8).write(to: out.appending(path: "expected.json"))
  }
}
