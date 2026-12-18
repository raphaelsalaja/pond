import Foundation
import Testing

@testable import PondSync

/// Edits a copy of `bucket-v1` as the phone does, then reads it back as a new device would.
@Suite struct EditTests {
  let bucket = vectorsFolder.appending(path: "bucket-v1")
  let password: String

  init() throws { password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String }

  func open() async throws -> (library: SyncedLibrary, store: DirectoryStore, keys: LibraryKeys) {
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-edit-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    let store = DirectoryStore(root: folder)
    let opened = try await RemoteLibrary.open(store, secret: password)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await library.refresh()
    return (library, store, opened.keys)
  }

  /// What a device that only reads the bucket sees at `path`.
  func read(_ store: RemoteStore, _ keys: LibraryKeys, _ path: String) async throws -> JSON? {
    let reader = LibraryReader(remote: store, keys: keys, state: MemoryState())
    try await reader.pull()
    return try await reader.content(path).flatMap(JSON.parse)
  }

  @Test func editsReachOtherDevicesAndKeepEveryOtherField() async throws {
    let (library, store, keys) = try await open()
    let before = try #require(try await read(store, keys, "items/s1.info/info.json"))
    let edited = try await library.edit(
      folder: "items/s1.info",
      [.title("  Tidepool, Late  "), .tags(["sea", "Sea", " dusk ", ""]), .rating(4), .favorite(true), .notes("")])
    #expect(edited.title == "Tidepool, Late")
    #expect(edited.tags == ["sea", "dusk"])
    #expect(edited.rating == 4)
    #expect(edited.favorite)

    let after = try #require(try await read(store, keys, "items/s1.info/info.json"))
    #expect(after["title"] == .string("Tidepool, Late"))
    #expect(after["notes"] == .null)
    #expect(after["userData"]?["rating"] == .number(4))
    #expect(after["userData"]?["favorite"] == .bool(true))
    /// A `userData` the record didn't have is written whole, so a computer can read it.
    #expect(after["userData"]?["rotate"] == .number(0))
    #expect(after["files"] == before["files"])
    #expect(after["url"] == before["url"])

    #expect(try await library.saves(SaveQuery(scope: .favorites)).map(\.folder) == ["items/s1.info"])
    #expect(try await library.saves(SaveQuery(scope: .tag("dusk"))).map(\.folder) == ["items/s1.info"])
    #expect(try await library.search("late").map(\.folder) == ["items/s1.info"])
  }

  @Test func anEditMergesWithAnotherDevicesEditToTheSameSave() async throws {
    let (library, store, keys) = try await open()
    /// A computer changes the notes, knowing the current version, while the phone hasn't read it yet.
    let state = MemoryState()
    try await LibraryReader(remote: store, keys: keys, state: state).pull()
    let computer = try LibraryWriter(remote: store, keys: keys, state: state, deviceName: "Studio")
    var record = try #require(try await read(store, keys, "items/s1.info/info.json"))
    record["notes"] = .string("From the Mac")
    let staged = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
    try record.encoded().write(to: staged)
    try await computer.commit([.write(path: "items/s1.info/info.json", file: staged)])

    try await library.edit(folder: "items/s1.info", [.tags(["phone"])])
    try await library.refresh()
    let merged = try #require(try await library.save(folder: "items/s1.info"))
    #expect(merged.notes == "From the Mac")
    #expect(merged.tags == ["phone"])
  }

  @Test(arguments: [0, LibraryWriter.inlineBytes])
  func phoneAssignmentFollowsARenameItHasNotReceived(noteLength: Int) async throws {
    let (library, store, keys) = try await open()
    let computer = try LibraryWriter(remote: store, keys: keys, state: MemoryState(), deviceName: "Studio")
    let staged = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
    defer { try? FileManager.default.removeItem(at: staged) }
    func catalog(_ tags: String) async throws {
      try Data(#"{"tags":[\#(tags)]}"#.utf8).write(to: staged)
      try await computer.commit([.write(path: "tags.json", file: staged)])
    }

    try await catalog(#"{"id":"t1","name":"sea"}"#)
    try await library.refresh()
    try await catalog(#"{"id":"t1","name":"ocean"},{"id":"t2","name":"sea"}"#)

    let folder = "items/s3.info"
    let notes = String(repeating: "x", count: noteLength)
    let local = try await library.edit(folder: folder, [.notes(notes), .tags(["dusk", "Sea"])])
    #expect(local.tags == ["dusk", "Sea"])
    try await library.edit(folder: folder, [.title("Waves")])
    try await library.edit(folder: "items/s1.info", [.title("Tide")])
    try await library.refresh()

    let synced = try #require(try await library.save(folder: folder))
    #expect(synced.tags == ["dusk", "ocean"])
    #expect(synced.title == "Waves")
    let retitled = try #require(try await library.save(folder: "items/s1.info"))
    #expect(retitled.tags == ["ocean", "blue"])
    let fresh = try #require(try await read(store, keys, "\(folder)/info.json"))
    #expect(fresh["tags"] == .array([.string("dusk"), .string("ocean")]))
    #expect(try await library.refresh() == 0)
  }

  @Test func trashRestoreAndDeleteForever() async throws {
    let (library, store, keys) = try await open()
    let total = try await library.count()
    let trashed = try await library.edit(folder: "items/s1.info", [.trash])
    #expect(trashed.trashed)
    #expect(try await library.count() == total - 1)
    #expect(try await library.saves(SaveQuery(scope: .trash)).map(\.folder) == ["items/s1.info"])
    #expect(try await read(store, keys, "items/s1.info/info.json")?["deletedAt"]?.string != nil)

    try await library.edit(folder: "items/s1.info", [.restore])
    #expect(try await library.count() == total)

    try await library.deleteForever(folder: "items/s3.info")
    #expect(try await library.save(folder: "items/s3.info") == nil)
    let reader = LibraryReader(remote: store, keys: keys, state: MemoryState())
    try await reader.pull()
    for path in try await reader.paths() where path.hasPrefix("items/s3.info/") {
      #expect(try await reader.resolve(path) == .deleted)
    }
  }

  @Test func makesFoldersAndFilesSavesInThem() async throws {
    let (library, store, keys) = try await open()
    let ideas = try await library.createFolder(name: "Ideas")
    let nested = try await library.createFolder(name: "Colour", parentId: ideas.id)
    #expect(ideas.id.count == 26)
    try await library.renameFolder(id: nested.id, to: "Color")
    let folders = try await library.folders()
    #expect(LibraryFolder.tree(folders).map { "\($0.depth):\($0.folder.name)" }.suffix(2) == ["0:Ideas", "1:Color"])

    try await library.edit(folder: "items/s1.info", [.folders([ideas.id, ideas.id])])
    #expect(try await library.count(SaveQuery(scope: .folder(ideas.id))) == 1)
    #expect(try await library.folderCounts()[ideas.id] == 1)
    #expect(try await library.saves(SaveQuery(scope: .unsorted)).map(\.folder).contains("items/s1.info") == false)

    let document = try #require(try await read(store, keys, "organization.json"))
    #expect(document["data"]?["folders"]?.array?.count == folders.count)
    #expect(document["data"]?["views"] != nil)
  }

  @Test func sortsAndFiltersByKind() async throws {
    let (library, _, _) = try await open()
    try await library.edit(folder: "items/s3.info", [.rating(5)])
    #expect(try await library.saves(SaveQuery(sort: .rating)).first?.folder == "items/s3.info")
    let oldest = try await library.saves(SaveQuery(sort: .oldest)).map(\.folder)
    let newest = try await library.saves(SaveQuery()).map(\.folder)
    #expect(oldest == newest.reversed())
    let images = try await library.saves(SaveQuery(kind: .images))
    #expect(images.allSatisfy { SaveIndex.kind($0) == .images })
  }
}
