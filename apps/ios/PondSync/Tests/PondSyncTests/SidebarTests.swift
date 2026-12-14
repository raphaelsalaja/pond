import Foundation
import Testing

@testable import PondSync

/// The desktop sidebar's views the phone shows: Untagged, Recently Added and Quick Access.
@Suite struct SidebarTests {
  let bucket = vectorsFolder.appending(path: "bucket-v1")

  @Test func untaggedAndRecentlyAddedPickTheSameSavesAsTheDesktop() async throws {
    let password = try loadJSON(bucket.appending(path: "expected.json"))["password"] as! String
    let folder = FileManager.default.temporaryDirectory.appending(path: "pond-sidebar-\(UUID().uuidString)")
    try FileManager.default.copyItem(at: bucket.appending(path: "objects"), to: folder)
    let store = DirectoryStore(root: folder)
    let opened = try await RemoteLibrary.open(store, secret: password)
    let database = FileManager.default.temporaryDirectory.appending(path: "pond-\(UUID().uuidString).db")
    let library = try SyncedLibrary(remote: store, keys: opened.keys, manifest: opened.manifest, database: database)
    try await library.refresh()

    let all = try library.reader.saves(SaveQuery(), limit: 100, offset: 0)
    #expect(!all.isEmpty)
    let untagged = try library.reader.saves(SaveQuery(scope: .untagged), limit: 100, offset: 0)
    #expect(Set(untagged.map(\.folder)) == Set(all.filter { $0.tags.isEmpty }.map(\.folder)))
    #expect(try library.reader.count(SaveQuery(scope: .untagged)) == untagged.count)

    /// Tagging a Save takes it out of Untagged.
    if let first = untagged.first {
      try await library.edit(folder: first.folder, [.tags(["kept"])])
      #expect(try library.reader.count(SaveQuery(scope: .untagged)) == untagged.count - 1)
    }

    let since = Date().addingTimeInterval(-SaveIndex.recentlyAddedWindow)
    let recent = try library.reader.saves(SaveQuery(scope: .recentlyAdded), limit: 100, offset: 0)
    #expect(Set(recent.map(\.folder)) == Set(all.filter { ($0.savedAt ?? .distantPast) >= since }.map(\.folder)))
  }

  @Test func quickAccessListsPinnedFoldersInTheDesktopsOrder() {
    let settings = JSON.parse(
      Data(
        """
        {"schemaVersion":1,"data":{"folderViews":{
          "references":{"quickAccess":true,"quickAccessOrder":1},
          "moodboard":{"quickAccess":true,"quickAccessOrder":0},
          "archive":{"quickAccess":false},
          "loose":{"quickAccess":true},
          "plain":{"layout":"grid"}
        }}}
        """.utf8))
    #expect(LibrarySettings.quickAccess(settings) == ["moodboard", "references", "loose"])
    #expect(LibrarySettings.quickAccess(nil) == [])
  }
}
