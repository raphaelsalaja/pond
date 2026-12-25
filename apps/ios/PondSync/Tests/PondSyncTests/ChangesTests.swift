import Foundation
import Testing

@testable import PondSync

/// The count a Save's screen compares when it closes, to skip reading the lists again when nothing changed.
@Suite struct ChangesTests {
  @Test func readingCountsNothing() async throws {
    let (library, _, _) = try await EditTests().open()
    let read = library.changes
    let save = try #require(try await library.save(folder: "items/s1.info"))
    for file in save.files { _ = try await library.version(folder: save.folder, file: file) }
    _ = try library.reader.saves(SaveQuery(text: "tide"), limit: 50)
    _ = try await library.tags()
    _ = try await library.folders()
    _ = try await library.pendingRequests()
    _ = try await library.recognizedText(folder: save.folder)
    #expect(library.changes == read)
    #expect(!library.changes.isNewer(than: read, searching: true))
    #expect(library.changes.isNewer(than: nil))
  }

  @Test func everyWriteCounts() async throws {
    let (library, _, _) = try await EditTests().open()
    func expectNewer(_ name: Comment, _ write: () async throws -> Void) async throws {
      let read = library.changes
      try await write()
      #expect(library.changes.isNewer(than: read), name)
    }
    for edit: SaveEdit in [
      .title("Late"), .notes("Low tide"), .tags(["sea"]), .rating(4), .favorite(true), .folders([]), .trash, .restore,
    ] {
      try await expectNewer("\(edit)") { try await library.edit(folder: "items/s1.info", [edit]) }
    }
    let ideas = try await library.createFolder(name: "Ideas")
    try await expectNewer("New folder") { try await library.createFolder(name: "Colour") }
    try await expectNewer("Rename") { try await library.renameFolder(id: ideas.id, to: "Notes") }
    try await expectNewer("Request") { try await library.requestLink(URL(string: "https://example.com")!) }
    try await expectNewer("Refresh") { try await library.refresh() }
    try await expectNewer("Delete") { try await library.deleteForever(folder: "items/s3.info") }
    /// A failed edit may have written part of its work.
    try await expectNewer("Failed edit") {
      await #expect(throws: SyncError.self) { try await library.edit(folder: "items/none.info", [.trash]) }
    }
  }

  @Test func recognizedTextCountsOnlyForASearch() async throws {
    let (library, _, _) = try await EditTests().open()
    let read = library.changes
    try await library.setRecognizedText(folder: "items/s1.info", text: "Harbour Master")
    #expect(!library.changes.isNewer(than: read))
    #expect(library.changes.isNewer(than: read, searching: true))
  }
}
