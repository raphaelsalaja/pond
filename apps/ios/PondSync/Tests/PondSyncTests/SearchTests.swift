import Foundation
import Testing

@testable import PondSync

/// Text the desktop adds to a Save, and text the phone reads itself, become searchable.
@Suite struct SearchTests {
  let bucket = vectorsFolder.appending(path: "bucket-v1")

  @Test func findsSavesByTheirCaptionsAndByTextReadOnThePhone() async throws {
    let password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-search-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    let store = DirectoryStore(root: folder)
    let opened = try await RemoteLibrary.open(store, secret: password)

    /// A computer adds captions and recognized text for s1 after it was saved.
    let state = MemoryState()
    try await LibraryReader(remote: store, keys: opened.keys, state: state).pull()
    let computer = try LibraryWriter(remote: store, keys: opened.keys, state: state, deviceName: "Studio")
    let doc: JSON = .object([
      "schemaVersion": .number(1), "updatedAt": .number(1),
      "data": .object([
        "caption": .string("A heron standing in shallow water"),
        "ocrText": .string("LOW TIDE 06:42"),
        "suggestedTags": .array([.string("wading-bird")]),
      ]),
    ])
    let staged = FileManager.default.temporaryDirectory.appending(path: "\(UUID().uuidString).json")
    try doc.encoded().write(to: staged)
    try await computer.commit([.write(path: "items/s1.info/enrichment.json", file: staged)])

    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(
      remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await library.refresh()
    #expect(try await library.search("heron").map(\.folder) == ["items/s1.info"])
    #expect(try await library.search("tide").map(\.folder) == ["items/s1.info"])
    #expect(try await library.search("wading").map(\.folder) == ["items/s1.info"])

    /// An edit to the record keeps the captions searchable.
    try await library.edit(folder: "items/s1.info", [.title("Evening")])
    #expect(try await library.search("heron").map(\.folder) == ["items/s1.info"])

    /// Text the phone reads stays on the phone, beside the desktop's.
    try await library.setRecognizedText(folder: "items/s1.info", text: "Harbour Master")
    #expect(try await library.search("harbour").map(\.folder) == ["items/s1.info"])
    #expect(try await library.search("heron").map(\.folder) == ["items/s1.info"])
    #expect(try await library.recognizedText(folder: "items/s1.info") == "Harbour Master")
  }
}
