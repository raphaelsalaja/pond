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
      let tags = try await resolve("items", example.base, example.older, example.newer)
      #expect(tags.map { Array($0.utf8) } == example.expected.map { Array($0.utf8) }, "\(example.name)")
    }
  }

  @Test(arguments: ["items", "trash"])
  func keepsOfflineAdditionsAndLaterRemovals(folder: String) async throws {
    let tags = try await resolve(folder, ["sea"], ["sea", "red"], ["sea", "blue"],
      then: (["sea", "red", "studio"], ["sea", "blue", "laptop"]))
    #expect(tags == ["sea", "studio", "laptop"])
  }

  private func resolve(
    _ folder: String, _ original: [String], _ older: [String], _ newer: [String],
    then edits: ([String], [String])? = nil
  ) async throws -> [String] {
    let path = "\(folder)/abc.info/info.json"
    let state = MemoryState()
    let keys = LibraryKeys(libraryKey: Data(repeating: 1, count: 32))
    let reader = LibraryReader(remote: MemoryStore(), keys: keys, state: state)

    func write(_ device: String, _ counter: Int, _ parents: [Version], _ tags: [String]) throws -> Version {
      let version = Version(device: device, counter: counter)
      let data = try JSON.object(["tags": .array(tags.map(JSON.string))]).encoded()
      let entry = Entry(
        path: path, version: version, basedOn: parents, deleted: false, size: data.count,
        mtimeMs: Double(counter), sha256: Crypto.sha256(data), chunks: [], inline: data.base64EncodedString())
      try History.add(state, entry)
      return version
    }

    let base = try write("a", 1, [], original)
    let left = try write("a", 2, [base], older)
    let right = try write("b", 2, [base], newer)
    if let edits {
      let first = try #require(try await reader.content(path))
      #expect(JSON.parse(first)?["tags"] == .array([.string("sea"), .string("red"), .string("blue")]))
      _ = try write("a", 3, [left, right], edits.0)
      _ = try write("b", 3, [left, right], edits.1)
    }
    let data = try #require(try await reader.content(path))
    let tags = try #require(JSON.parse(data)?["tags"]?.array)
    return try tags.map { item in try #require(item.string) }
  }
}
