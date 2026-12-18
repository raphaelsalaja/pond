import Foundation
import Testing

@testable import PondSync

@Suite struct SaveTagTests {
  @Test func matchesDesktopTagSpellings() async throws {
    struct Example: Decodable {
      let name: String
      let base, older, newer, expected: [String]
    }
    let data = try Data(contentsOf: vectorsFolder.appending(path: "save-tags.json"))
    for example in try JSONDecoder().decode([Example].self, from: data) {
      let save = Save()
      let base = try save.write("a", 1, [], example.base)
      try save.write("a", 2, [base], example.older)
      try save.write("b", 2, [base], example.newer)
      let tags = try await save.tags()
      #expect(tags.map { Array($0.utf8) } == example.expected.map { Array($0.utf8) }, "\(example.name)")
    }
  }

  @Test(arguments: ["items", "trash"])
  func keepsOfflineAdditionsAndLaterRemovals(folder: String) async throws {
    let save = Save(folder: folder)
    let base = try save.write("a", 1, [], ["sea"])
    let left = try save.write("a", 2, [base], ["sea", "red"])
    let right = try save.write("b", 2, [base], ["sea", "blue"])
    #expect(try await save.tags() == ["sea", "red", "blue"])

    try save.write("a", 3, [left, right], ["sea", "red", "studio"])
    try save.write("b", 3, [left, right], ["sea", "blue", "laptop"])
    #expect(try await save.tags() == ["sea", "studio", "laptop"])
  }

  @Test(arguments: [1.0, 2.0, 3.0])
  func competingRenamesFollowCatalogTimeEvenAfterATitleEdit(oceanTime: Double) async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    try save.catalog("a", 2, [tag], ["ocean"], from: "sea", time: oceanTime)
    try save.catalog("b", 2, [tag], ["coast"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"])
    let renamed = try save.write("a", 2, [base], ["ocean"])
    try save.write("a", 3, [renamed], ["ocean"], title: "Tide")
    try save.write("b", 2, [base], ["coast"])
    #expect(try await save.tags() == [oceanTime > 2 ? "ocean" : "coast"])
  }

  @Test func removingATagAlsoRemovesItsRenamedAssignment() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], [])
    #expect(try await save.tags() == [])
  }

  @Test func keepsAnIndependentAdditionAlongsideARename() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], ["sea", "blue"])
    #expect(try await save.tags() == ["ocean", "blue"])
  }

  @Test func removingAnAssignmentSurvivesTwoRenamesOfTheSameTag() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let first = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    try save.catalog("a", 3, [first], ["water"], from: "ocean")
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 3, [base], ["water"])
    try save.write("b", 2, [base], ["blue"])
    #expect(try await save.tags() == ["blue"])
  }

  @Test(arguments: [true, false])
  func settledRemovalSurvivesCatalogChanges(reuse: Bool) async throws {
    let save = Save()
    let first = try save.catalog("a", 1, [], ["sea"])
    let renamed = try save.catalog("a", 2, [first], ["ocean"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"], tagRefs: [("tag0", "sea")])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], [])
    #expect(try await save.tags() == [])
    try save.catalog("a", 3, [renamed], reuse ? ["ocean", "sea"] : [])
    #expect(try await save.tags() == [])
  }

  @Test func newlyAssignedTagWithAReusedNameHasItsOwnIdentity() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let renamed = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    try save.catalog("a", 3, [renamed], ["ocean", "sea"])
    let base = try save.write("a", 1, [], ["sea"], tagRefs: [("tag1", "sea")])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], [])
    #expect(try await save.tags() == ["ocean"])
  }

  @Test func keepsBothTagsWhenTheOldNameIsReused() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let first = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    try save.catalog("a", 3, [first], ["ocean", "sea"])
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 3, [base], ["ocean", "sea"])
    try save.write("b", 2, [base], ["sea", "blue"])
    #expect(try await save.tags() == ["sea", "blue", "ocean"])
  }

  @Test func losingRenameReusedByAnotherTagDoesNotAssignThatTag() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let first = try save.catalog("a", 2, [tag], ["ocean"], from: "sea", time: 3)
    try save.catalog("a", 3, [first], ["ocean", "coast"])
    try save.catalog("b", 2, [tag], ["coast"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], ["coast"])
    #expect(try await save.tags() == ["ocean"])
  }

  @Test func removingTheWinningRenameStillUntagsTheSave() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    try save.catalog("a", 2, [tag], ["ocean"], from: "sea", time: 3)
    try save.catalog("b", 2, [tag], ["coast"], from: "sea")
    let base = try save.write("a", 1, [], ["sea"])
    let renamed = try save.write("a", 2, [base], ["ocean"])
    try save.write("a", 3, [renamed], [])
    try save.write("b", 2, [base], ["coast"])
    #expect(try await save.tags() == [])
  }

  @Test func laterStarDoesNotChooseTheTagName() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let first = try save.catalog("a", 2, [tag], ["ocean"], from: "sea", time: 1)
    try save.catalog("a", 3, [first], ["ocean"], starred: true)
    try save.catalog("b", 2, [tag], ["coast"], from: "sea")
    let row = try #require(try await save.content("tags.json")["tags"]?.array?.first)
    #expect(row["name"] == .string("coast"))
    #expect(row["starred"] == .bool(true))
    let base = try save.write("a", 1, [], ["sea"])
    try save.write("a", 2, [base], ["ocean"])
    try save.write("b", 2, [base], ["coast"])
    #expect(try await save.tags() == ["coast"])
  }

  @Test(arguments: [true, false])
  func aNewAssignmentUsesTheCurrentNameEvenAfterReuse(reuse: Bool) async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let base = try save.write("a", 1, [], [])
    try save.write("b", 2, [base], ["sea"], tagRefs: [("tag0", "sea")])
    #expect(try await save.tags() == ["sea"])
    let renamed = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    if reuse { try save.catalog("a", 3, [renamed], ["ocean", "sea"]) }
    #expect(try await save.tags() == ["ocean"])
  }

  @Test(arguments: ["blue", "sea"])
  func concurrentAssignmentsKeepBothIdentitiesEvenWithIdenticalFiles(other: String) async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let renamed = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    try save.catalog("a", 3, [renamed], ["ocean", other])
    let base = try save.write("a", 1, [], [])
    try save.write("a", 2, [base], [other], tagRefs: [("tag1", other)])
    try save.write("b", 2, [base], ["sea"], tagRefs: [("tag0", "sea")])
    #expect(try await save.tags() == [other, "ocean"])
  }

  @Test(arguments: [true, false])
  func caseOnlyRenameWithoutHistoryUsesTheRecordedCatalogSpelling(renamed: Bool) async throws {
    let save = Save()
    try save.catalog("a", 2, [], ["Sea"])
    try save.write("b", 1, [], ["sea"], tagRefs: [("tag0", renamed ? "sea" : "Sea")])
    #expect(try await save.tags() == [renamed ? "Sea" : "sea"])
  }

  @Test func recordedIdentityWorksWithoutRenameHistory() async throws {
    let save = Save()
    try save.catalog("a", 2, [], ["ocean", "sea"])
    try save.write("b", 1, [], ["sea"], tagRefs: [("tag0", "sea")])
    #expect(try await save.tags() == ["ocean"])
  }

  @Test func caseVariantsKeepTheirOwnIdentities() async throws {
    let save = Save()
    try save.catalog("a", 2, [], ["Animation", "motion", "ocean"])
    try save.write(
      "b", 1, [], ["Motion", "motion", "sea"],
      tagRefs: [("tag0", "Motion"), ("tag1", "motion"), ("tag2", "sea")])
    #expect(try await save.tags() == ["Animation", "motion", "ocean"])
  }

  @Test func aRenameNeverDuplicatesASpellingOnTheSave() async throws {
    let save = Save()
    try save.catalog("a", 2, [], ["motion"])
    try save.write("b", 1, [], ["Motion", "motion"], tagRefs: [("tag0", "Motion"), nil])
    #expect(try await save.tags() == ["Motion", "motion"])
  }

  @Test func referencesMatchACaseVariantOnlyByItsSpelling() throws {
    let rows = ["Motion", "motion", "sea"].enumerated().map { index, name in
      JSON.object(["id": .string("tag\(index)"), "name": .string(name)])
    }
    let catalog = try #require(JSONMerge.TagCatalog(.object(["tags": .array(rows)])))
    let refs = try #require(catalog.references(for: [" Motion", "motion", "MOTION", "Sea"]))
    #expect(refs.map { $0?.id } == ["tag0", "tag1", nil, "tag2"])
    let twice = JSON.object(["tags": .array(rows + [.object(["id": .string("tag3"), "name": .string("sea ")])])])
    #expect(JSONMerge.TagCatalog(twice) == nil)
  }

  @Test func neitherAnUnknownNorADeletedIdentityChangesNames() async throws {
    let save = Save()
    let tag = try save.catalog("a", 1, [], ["sea"])
    let renamed = try save.catalog("a", 2, [tag], ["ocean"], from: "sea")
    try save.catalog("a", 3, [renamed], [])
    try save.write("b", 2, [], ["sea", "blue"], tagRefs: [("tag0", "sea"), nil])
    #expect(try await save.tags() == ["sea", "blue"])
  }

  @Test(arguments: [true, false])
  func lateCatalogSnapshotRevisitsAffectedSavesAndFindsEarlierRenames(conflict: Bool) async throws {
    let save = Save(state: try SQLiteState(Database(path: ":memory:")))
    let tag = try save.catalog("a", 1, [], ["sea"])
    let base = try save.write("a", 1, [], ["sea"], tagRefs: [("tag0", "sea")])
    if conflict {
      try save.write("a", 2, [base], ["ocean"])
      try save.write("b", 2, [base], [])
    }
    #expect(try await save.tags() == (conflict ? ["ocean"] : ["sea"]))
    let other = Save(folder: "trash", state: save.state)
    try other.write("d", 1, [], ["blue"], tagRefs: [("other", "blue")])

    let source = Save()
    let rename = try source.catalog("c", 1, [tag], ["ocean"], from: "sea")
    let star = try source.catalog("c", 2, [rename], ["ocean"], starred: true)
    let first = try #require(try source.state.entry(rename.id))
    let last = try #require(try source.state.entry(star.id))
    func put(_ key: String, _ value: some Encodable) async throws -> String {
      let box = try Crypto.seal(save.keys.logSealKey, JSONEncoder().encode(value), context: key)
      try await save.remote.put(key, box)
      return Crypto.sha256(box)
    }
    let batch = Batch(device: "c", deviceName: "c", seq: 1, prev: "", createdAt: "", entries: [first, last])
    let hash = try await put(RemoteKeys.batch("c", 1), batch)
    _ = try await put(RemoteKeys.snapshot("c"), Snapshot(device: "c", seq: 1, last: hash, entries: [last]))
    _ = try await put(RemoteKeys.head("c"), Head(seq: 1, last: hash, snapshotSeq: 1, deviceName: "c"))
    let changed = try await save.reader.pull()
    #expect(changed.contains(save.path))
    #expect(!changed.contains(other.path))
    #expect(try await save.tags() == (conflict ? [] : ["ocean"]))
  }

  private struct Save {
    let state: StateStore
    let path: String
    let reader: LibraryReader
    let keys = LibraryKeys(libraryKey: Data(repeating: 1, count: 32))
    let remote = MemoryStore()

    init(folder: String = "items", state: StateStore = MemoryState()) {
      self.state = state
      path = "\(folder)/abc.info/info.json"
      reader = LibraryReader(remote: remote, keys: keys, state: state)
    }

    @discardableResult
    func write(
      _ device: String, _ counter: Int, _ parents: [Version], _ tags: [String], title: String? = nil, tagRefs: [(id: String, name: String)?]? = nil
    ) throws -> Version {
      var value = JSON.object(["tags": .array(tags.map(JSON.string))])
      if let title { value["title"] = .string(title) }
      return try add(path, Version(device: device, counter: counter), parents, value, Double(counter), tagRefs: tagRefs)
    }

    @discardableResult
    func catalog(
      _ device: String, _ counter: Int, _ parents: [Version], _ names: [String],
      from: String? = nil, time: Double? = nil, starred: Bool = false
    ) throws -> Version {
      let rows = names.enumerated().map { index, name in
        var tag = JSON.object(["id": .string("tag\(index)"), "name": .string(name)])
        if starred { tag["starred"] = .bool(true) }
        return tag
      }
      let version = Version(device: device, counter: counter + 10)
      return try add("tags.json", version, parents, .object(["tags": .array(rows)]), time ?? Double(counter), from)
    }

    func add(
      _ path: String, _ version: Version, _ parents: [Version], _ value: JSON, _ time: Double, _ from: String? = nil, tagRefs: [(id: String, name: String)?]? = nil
    ) throws -> Version {
      let data = try value.encoded()
      var entry = Entry(
        path: path, version: version, basedOn: parents, deleted: false, size: data.count,
        mtimeMs: time, sha256: Crypto.sha256(data), chunks: [], inline: data.base64EncodedString())
      if let from, let tag = value["tags"]?.array?.first {
        var wire = try JSONDecoder().decode(JSON.self, from: JSONEncoder().encode(entry))
        wire["tagRenames"] = .array([.object([
          "id": try #require(tag["id"]), "from": .string(from), "to": try #require(tag["name"]),
        ])])
        entry = try JSONDecoder().decode(Entry.self, from: wire.encoded())
      }
      if let tagRefs {
        var wire = try JSONDecoder().decode(JSON.self, from: JSONEncoder().encode(entry))
        wire["tagRefs"] = .array(tagRefs.map { ref in
          guard let ref else { return .null }
          return .object(["id": .string(ref.id), "name": .string(ref.name)])
        })
        entry = try JSONDecoder().decode(Entry.self, from: wire.encoded())
      }
      try History.add(state, entry)
      return version
    }

    func content(_ path: String) async throws -> JSON {
      let data = try #require(try await reader.content(path))
      return try #require(JSON.parse(data))
    }

    func tags() async throws -> [String] {
      let tags = try #require(try await content(path)["tags"]?.array)
      return try tags.map { item in try #require(item.string) }
    }
  }
}
