import Foundation
import Testing

@testable import PondSync

/// A bucket in memory whose reads can fail or be counted. Only `v1/objects/` reads count:
/// one per record too large to travel inside its batch.
private actor FlakyStore: RemoteStore {
  let base = MemoryStore()
  private(set) var fetches = 0
  private var failing: (@Sendable (_ key: String, _ fetches: Int) -> Bool)?
  private var damaged: [String: SyncError?] = [:]

  /// Refuses each read `match` picks, given its key and how many records were fetched so far. Nil works again.
  func fail(_ match: (@Sendable (String, Int) -> Bool)?) { failing = match }
  /// Makes one object unreadable: missing, or refused with `error`. Every other read works.
  func damage(_ key: String, with error: SyncError? = nil) { damaged.updateValue(error, forKey: key) }
  func repair() { damaged = [:] }
  func resetFetches() { fetches = 0 }

  func get(_ key: String) async throws -> Data? {
    if key.hasPrefix("v1/objects/") { fetches += 1 }
    if failing?(key, fetches) == true { throw SyncError.unreachable("offline") }
    if let error = damaged[key] {
      if let error { throw error }
      return nil
    }
    return try await base.get(key)
  }

  func put(_ key: String, _ body: Data) async throws { try await base.put(key, body) }
  func exists(_ key: String) async throws -> Bool { try await base.exists(key) }
  func listFolders(_ prefix: String) async throws -> [String] { try await base.listFolders(prefix) }
}

/// A refresh that stops early must leave nothing behind: the next one indexes what it missed.
@Suite struct RefreshTests {
  let keys = LibraryKeys(libraryKey: Data(repeating: 7, count: 32))
  let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")

  func open(_ store: RemoteStore) throws -> SyncedLibrary {
    let manifest = LibraryManifest(format: 1, libraryId: "refresh", createdAt: "", keys: [])
    return try SyncedLibrary(remote: store, keys: keys, manifest: manifest, database: database)
  }

  func computer(_ store: RemoteStore) throws -> LibraryWriter {
    try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "Studio")
  }

  func folder(_ number: Int) -> String { String(format: "items/s%03d.info", number) }

  /// A record too large to travel inside its batch, so reading it takes a request of its own.
  func record(_ number: Int, title: String, tags: [String] = []) throws -> Data {
    try JSON.object([
      "id": .string("s\(number)"), "title": .string(title), "url": .string("https://example.com/\(number)"),
      "tags": .array(tags.map(JSON.string)),
      "notes": .string("\(number) \(title) " + String(repeating: "x", count: LibraryWriter.inlineBytes)),
    ]).encoded()
  }

  func commit(_ writer: LibraryWriter, _ files: [(path: String, data: Data)]) async throws {
    let staged = FileManager.default.temporaryDirectory.appending(path: "pond-refresh-\(UUID().uuidString)")
    try FileManager.default.createDirectory(at: staged, withIntermediateDirectories: true)
    defer { try? FileManager.default.removeItem(at: staged) }
    try await writer.commit(try files.enumerated().map { index, file in
      let url = staged.appending(path: "\(index)")
      try file.data.write(to: url)
      return .write(path: file.path, file: url)
    })
  }

  func write(_ writer: LibraryWriter, _ numbers: Range<Int>, title: String) async throws {
    try await commit(writer, try numbers.map { ("\(folder($0))/info.json", try record($0, title: title)) })
  }

  func titles(_ library: SyncedLibrary) async throws -> [String?] {
    try await library.recent(limit: 1000).map(\.title)
  }

  /// The object that holds one record's content.
  func key(_ number: Int, title: String) throws -> String {
    RemoteKeys.chunk(Crypto.chunkId(keys, try record(number, title: title)))
  }

  func unindexed() throws -> Set<String> {
    try SQLiteState(try Database(path: database.path(percentEncoded: false))).unindexed()
  }

  @Test(arguments: [false, true]) func indexesWhatAFailedFetchMissed(reopened: Bool) async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    var library = try open(store)
    try await write(writer, 0..<3, title: "Old")
    try await library.refresh()

    try await write(writer, 0..<3, title: "New")
    await store.fail { key, _ in key.hasPrefix("v1/objects/") }
    await #expect(throws: SyncError.unreachable("offline")) { try await library.refresh() }
    #expect(try await titles(library) == ["Old", "Old", "Old"])

    /// The app can quit before the next refresh, so what's missing has to be on disk.
    if reopened { library = try open(store) }
    await store.fail(nil)
    #expect(try await library.refresh() == 3)
    #expect(try await titles(library) == ["New", "New", "New"])
    #expect(try unindexed().isEmpty)
    #expect(try await library.refresh() == 0)
  }

  @Test func indexesWhatOneDeviceChangedWhenReadingAnotherFails() async throws {
    let store = FlakyStore()
    let writers = [try computer(store), try computer(store)].sorted { $0.device < $1.device }
    let library = try open(store)
    try await write(writers[0], 0..<1, title: "Old")
    try await write(writers[1], 1..<2, title: "Old")
    try await library.refresh()

    /// Devices are read in order, so the first one's cursor has moved when the second one's head fails.
    try await commit(writers[0], [("\(folder(2))/info.json", try record(2, title: "New"))])
    let head = RemoteKeys.head(writers[1].device)
    await store.fail { key, _ in key == head }
    await #expect(throws: SyncError.unreachable("offline")) { try await library.refresh() }

    await store.fail(nil)
    #expect(try await library.refresh() == 1)
    #expect(try await library.save(folder: folder(2))?.title == "New")
  }

  @Test func renamesATagWhoseCatalogFailedToLoad() async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    let library = try open(store)
    func catalog(_ name: String) throws -> (path: String, data: Data) {
      let padding = String(repeating: "x", count: LibraryWriter.inlineBytes)
      return ("tags.json", Data(#"{"tags":[{"id":"t1","name":"\#(name)"}],"padding":"\#(padding)"}"#.utf8))
    }
    try await commit(writer, [try catalog("sea"), ("\(folder(0))/info.json", try record(0, title: "Old", tags: ["sea"]))])
    try await library.refresh()
    #expect(try await library.save(folder: folder(0))?.tags == ["sea"])

    /// Only `tags.json` changed. Which Saves that touches is worked out after the cursor has moved.
    try await commit(writer, [try catalog("ocean")])
    await store.fail { key, _ in key.hasPrefix("v1/objects/") }
    await #expect(throws: SyncError.unreachable("offline")) { try await library.refresh() }

    await store.fail(nil)
    try await library.refresh()
    #expect(try await library.save(folder: folder(0))?.tags == ["ocean"])
  }

  @Test func fetchesOnlyWhatAnEarlierRefreshDidNotIndex() async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    let library = try open(store)
    try await write(writer, 0..<300, title: "Old")
    try await library.refresh()

    try await write(writer, 0..<300, title: "New")
    await store.resetFetches()
    await store.fail { _, fetches in fetches == 280 }
    await #expect(throws: SyncError.unreachable("offline")) { try await library.refresh() }
    #expect(try unindexed().count == 21)

    await store.fail(nil)
    await store.resetFetches()
    #expect(try await library.refresh() == 21)
    #expect(await store.fetches == 21)
    #expect(Set(try await titles(library)) == ["New"])
  }

  @Test(arguments: [false, true]) func oneUnreadableRecordLeavesTheRestWorking(firstOpen: Bool) async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    let library = try open(store)
    if !firstOpen {
      try await write(writer, 0..<5, title: "Old")
      try await library.refresh()
    }
    try await write(writer, 0..<5, title: "New")
    let lost = try key(2, title: "New")
    await store.damage(lost)

    /// The first refresh to meet it says so, once everything else is indexed.
    await #expect(throws: SyncError.missingObject(lost)) { try await library.refresh() }
    #expect(try await library.save(folder: folder(2))?.title == (firstOpen ? nil : "Old"))
    #expect(try await titles(library).filter { $0 == "New" }.count == 4)
    #expect(try unindexed() == ["\(folder(2))/info.json"])

    /// Later refreshes ask for it once each, and new Saves still arrive.
    await store.resetFetches()
    #expect(try await library.refresh() == 0)
    #expect(await store.fetches == 1)
    try await write(writer, 5..<6, title: "New")
    #expect(try await library.refresh() == 1)
    #expect(await store.fetches == 3)

    await store.repair()
    #expect(try await library.refresh() == 1)
    #expect(try await library.save(folder: folder(2))?.title == "New")
    #expect(try unindexed().isEmpty)
    await store.resetFetches()
    #expect(try await library.refresh() == 0)
    #expect(await store.fetches == 0)
  }

  /// A failure that looks like a dropped connection stops the refresh, but the next one leaves that record for last.
  @Test func aRecordThatAlwaysTimesOutCannotHoldBackTheRest() async throws {
    let store = FlakyStore()
    try await write(try computer(store), 0..<5, title: "New")
    let library = try open(store)
    let error = SyncError.unreachable("timed out")
    await store.damage(try key(0, title: "New"), with: error)
    await #expect(throws: error) { try await library.refresh() }
    #expect(try await library.count() == 0)
    await #expect(throws: error) { try await library.refresh() }
    #expect(try await library.count() == 4)

    /// The first full pass is done, so only the one that failed is asked for again.
    await store.resetFetches()
    await #expect(throws: error) { try await library.refresh() }
    #expect(await store.fetches == 1)
  }

  @Test func asksForOnlyAFewUnreadableRecordsInEachRefresh() async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    let library = try open(store)
    try await write(writer, 0..<1, title: "Old")
    try await library.refresh()
    try await write(writer, 1..<11, title: "New")
    for number in 1..<11 { await store.damage(try key(number, title: "New"), with: .bucket(status: 403, code: "Archived", message: "")) }

    var asked: [Int] = []
    for _ in 0..<8 {
      await store.resetFetches()
      _ = try? await library.refresh()
      asked.append(await store.fetches)
    }
    /// Ten new ones, three at a time. The last of them leaves room to try three again, as every refresh after it does.
    #expect(asked == [3, 3, 3, 4, 3, 3, 3, 3])
    #expect(try unindexed().count == 10)

    /// Each refresh starts with the ones tried longest ago, so none is left out.
    await store.repair()
    #expect(try await library.refresh() == 10)
    #expect(try await library.count() == 11)
  }

  @Test func anUnreadableCatalogLeavesOtherSavesWorking() async throws {
    let store = FlakyStore()
    let writer = try computer(store)
    let library = try open(store)
    func catalog(_ name: String) -> Data {
      let padding = String(repeating: "x", count: LibraryWriter.inlineBytes)
      return Data(#"{"tags":[{"id":"t1","name":"\#(name)"}],"padding":"\#(padding)"}"#.utf8)
    }
    try await commit(writer, [("tags.json", catalog("sea")), ("\(folder(0))/info.json", try record(0, title: "Old", tags: ["sea"]))])
    try await library.refresh()

    let renamed = catalog("ocean")
    try await commit(writer, [("tags.json", renamed), ("\(folder(1))/info.json", try record(1, title: "New"))])
    await store.damage(RemoteKeys.chunk(Crypto.chunkId(keys, renamed)))
    try await library.refresh()
    #expect(try await library.save(folder: folder(1))?.title == "New")
    #expect(try await library.save(folder: folder(0))?.tags == ["sea"])

    await store.repair()
    try await library.refresh()
    #expect(try await library.save(folder: folder(0))?.tags == ["ocean"])
  }

  /// Two devices changed one Save, and the version both started from is in a log the snapshot let this phone skip.
  @Test func aConflictWaitsForTheLogItNeeds() async throws {
    let store = FlakyStore()
    let library = try open(store)
    try await library.refresh()
    func put(_ key: String, _ value: some Encodable) async throws -> String {
      let box = try Crypto.seal(keys.logSealKey, JSONEncoder().encode(value), context: key)
      try await store.put(key, box)
      return Crypto.sha256(box)
    }
    func entry(_ device: String, _ counter: Int, _ basedOn: [Version], number: Int, title: String, notes: String) throws -> Entry {
      let data = try JSON.object(["id": .string("s\(number)"), "title": .string(title), "notes": .string(notes)]).encoded()
      return Entry(
        path: "\(folder(number))/info.json", version: Version(device: device, counter: counter), basedOn: basedOn,
        deleted: false, size: data.count, mtimeMs: Double(counter), sha256: Crypto.sha256(data), chunks: [],
        inline: data.base64EncodedString())
    }
    func batch(_ device: String, _ seq: Int, prev: String, _ entries: [Entry]) async throws -> String {
      try await put(
        RemoteKeys.batch(device, seq),
        Batch(device: device, deviceName: device, seq: seq, prev: prev, createdAt: "", entries: entries))
    }
    let base = try entry("c", 1, [], number: 0, title: "Old", notes: "Old")
    let titled = try entry("c", 2, [base.version], number: 0, title: "New", notes: "Old")
    let noted = try entry("d", 1, [base.version], number: 0, title: "Old", notes: "New")
    let other = try entry("d", 2, [], number: 1, title: "Other", notes: "")
    let last = try await batch("c", 2, prev: try await batch("c", 1, prev: "", [base]), [titled])
    _ = try await put(RemoteKeys.snapshot("c"), Snapshot(device: "c", seq: 2, last: last, entries: [titled]))
    _ = try await put(RemoteKeys.head("c"), Head(seq: 2, last: last, snapshotSeq: 2, deviceName: "c"))
    let only = try await batch("d", 1, prev: "", [noted, other])
    _ = try await put(RemoteKeys.head("d"), Head(seq: 1, last: only, snapshotSeq: 0, deviceName: "d"))

    await store.damage(RemoteKeys.batch("c", 1))
    try await library.refresh()
    #expect(try await library.save(folder: folder(1))?.title == "Other")
    #expect(try await library.save(folder: folder(0)) == nil)

    await store.repair()
    try await library.refresh()
    let merged = try #require(try await library.save(folder: folder(0)))
    #expect(merged.title == "New")
    #expect(merged.notes == "New")
    #expect(try unindexed().isEmpty)
  }

  @Test func indexesAFolderRecordThatCouldNotBeRead() async throws {
    let root = FileManager.default.temporaryDirectory.appending(path: "pond-refresh-\(UUID().uuidString)")
    let file = root.appending(path: "\(folder(0))/info.json")
    try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
    try record(0, title: "Old").write(to: file)
    let library = try SyncedLibrary(folder: root, database: database)
    try await library.refresh()

    try record(0, title: "Heron").write(to: file)
    try FileManager.default.setAttributes([.posixPermissions: 0], ofItemAtPath: file.path())
    await #expect(throws: (any Error).self) { try await library.refresh() }

    try FileManager.default.setAttributes([.posixPermissions: 0o644], ofItemAtPath: file.path())
    #expect(try await library.refresh() == 1)
    #expect(try await titles(library) == ["Heron"])
  }
}
