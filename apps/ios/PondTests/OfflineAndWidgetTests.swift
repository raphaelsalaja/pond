import Foundation
import Testing

@testable import Pond

@Suite struct OfflineAndWidgetTests {
  @Test func trimKeepsPinnedFiles() async throws {
    let folder = URL.temporaryDirectory.appending(path: "cache-\(UUID().uuidString)")
    defer { try? FileManager.default.removeItem(at: folder) }
    let cache = FileCache(folder: folder, limit: 150)
    let favorite = try await cache.store(Data(count: 100), sha256: "favorite", name: "a.png")
    await cache.setPinned([favorite.lastPathComponent])
    // Older than the next file, so it would go first without the pin.
    try FileManager.default.setAttributes(
      [.modificationDate: Date.distantPast], ofItemAtPath: favorite.path(percentEncoded: false))
    let other = try await cache.store(Data(count: 100), sha256: "other", name: "b.png")

    #expect(FileManager.default.fileExists(atPath: favorite.path(percentEncoded: false)))
    #expect(!FileManager.default.fileExists(atPath: other.path(percentEncoded: false)))
  }

  @Test func widgetStoreDropsUnusedImages() throws {
    try FileManager.default.createDirectory(at: WidgetStore.folder, withIntermediateDirectories: true)
    try Data([1]).write(to: WidgetStore.imageURL("kept"))
    try Data([1]).write(to: WidgetStore.imageURL("gone"))
    try WidgetStore.write([WidgetSave(id: "kept", title: nil, aspect: 1, hasImage: true)])

    #expect(WidgetStore.read().map(\.id) == ["kept"])
    #expect(FileManager.default.fileExists(atPath: WidgetStore.imageURL("kept").path(percentEncoded: false)))
    #expect(!FileManager.default.fileExists(atPath: WidgetStore.imageURL("gone").path(percentEncoded: false)))
    try WidgetStore.write([])
  }
}
