import Foundation
import ImageIO
import Observation
import PondSync
import UIKit

/// The open Library: what the grid shows, search, refreshing, and files on demand.
@Observable @MainActor
final class LibraryModel {
  let saved: SavedLibrary
  private let library: SyncedLibrary
  private let cache: FileCache
  private let databaseURL: URL
  private let thumbnails = NSCache<NSString, UIImage>()
  private static let pageSize = 300

  private(set) var saves: [SaveSummary] = []
  private(set) var total = 0
  private(set) var refreshing = false
  private(set) var refreshedOnce = false
  private(set) var pulledAt: Date?
  private(set) var error: String?
  /// Links and photos sent from a phone that no computer has turned into Saves yet.
  private(set) var pending: [PendingRequest] = []
  /// How many sends are still going up to the bucket.
  private(set) var sending = 0
  private var hasMore = true
  var query = "" {
    didSet { if query != oldValue { reload() } }
  }

  init(saved: SavedLibrary) throws {
    self.saved = saved
    let id = saved.manifest.libraryId
    let support = URL.applicationSupportDirectory.appending(path: "Pond")
    databaseURL = support.appending(path: "\(id).db")
    cache = FileCache(folder: URL.cachesDirectory.appending(path: "Pond/\(id)"))
    library = try SyncedLibrary(
      remote: S3Store(settings: saved.bucket), keys: LibraryKeys(libraryKey: saved.libraryKey),
      manifest: saved.manifest, database: databaseURL, deviceName: UIDevice.current.name)
    thumbnails.countLimit = 400
    reload()
  }

  /// Reads what's new from the bucket. Errors stay on screen until the next refresh works.
  func refresh() async {
    guard !refreshing else { return }
    refreshing = true
    defer { refreshing = false }
    do {
      try await sendOutbox()
      try await library.refresh()
      error = nil
    } catch {
      self.error = ConnectFailure(error).message
    }
    refreshedOnce = true
    pulledAt = try? await library.pulledAt()
    reload()
  }

  func reload() {
    let text = query
    Task {
      let found = (try? await page(text: text, offset: 0)) ?? []
      guard text == query else { return }
      saves = found
      hasMore = found.count == Self.pageSize && text.isEmpty
      total = (try? await library.count()) ?? found.count
      if pulledAt == nil { pulledAt = try? await library.pulledAt() }
      if text.isEmpty { pending = (try? await library.pendingRequests()) ?? pending }
    }
  }

  /// Loads the next page when the grid nears its end.
  func loadMore(after save: SaveSummary) {
    guard hasMore, query.isEmpty, save.id == saves.last?.id else { return }
    hasMore = false
    Task {
      let next = (try? await page(text: "", offset: saves.count)) ?? []
      saves.append(contentsOf: next)
      hasMore = next.count == Self.pageSize
    }
  }

  private func page(text: String, offset: Int) async throws -> [SaveSummary] {
    text.isEmpty
      ? try await library.recent(limit: Self.pageSize, offset: offset)
      : try await library.search(text, limit: Self.pageSize)
  }

  // MARK: Saving

  /// Sends a link for a computer to capture. Throws with a message to show when it can't be sent.
  func saveLink(_ url: URL) async throws(SendFailure) {
    sending += 1
    defer { sending -= 1 }
    do {
      try await library.requestLink(url, deviceName: UIDevice.current.name)
    } catch {
      throw SendFailure(error)
    }
    reload()
  }

  /// Sends each file as its own Save. Stops at the first one that can't be sent.
  func saveFiles(_ files: [URL]) async throws(SendFailure) {
    sending += files.count
    defer { sending -= files.count }
    for file in files {
      do {
        try await library.requestFiles([file], deviceName: UIDevice.current.name)
      } catch {
        reload()
        throw SendFailure(error)
      }
    }
    reload()
  }

  /// Sends what the share extension couldn't, oldest first. Stops at the first that fails, to try again next refresh.
  private func sendOutbox() async throws {
    let device = UIDevice.current.name
    for item in Outbox.items() {
      if let link = item.link {
        try await library.requestLink(link, deviceName: device)
      } else if !item.files.isEmpty {
        try await library.requestFiles(item.files, deviceName: device)
      }
      Outbox.remove(item.folder)
    }
  }

  // MARK: Files

  /// A Save's file on disk, downloaded and decrypted the first time it's asked for.
  func fileURL(_ save: SaveSummary, _ file: SaveFile) async throws -> URL {
    guard let entry = try await library.version(folder: save.folder, file: file) else {
      throw SyncError.missingObject(file.path)
    }
    if let cached = await cache.cached(sha256: entry.sha256, name: file.path) { return cached }
    let data = try await library.fileData(entry)
    return try await cache.store(data, sha256: entry.sha256, name: file.path)
  }

  /// A downsampled image for the grid, so a 40 MB photo never decodes at full size.
  func thumbnail(_ save: SaveSummary, maxPixels: CGFloat) async -> UIImage? {
    guard let file = save.thumbnail else { return nil }
    let key = "\(save.folder)/\(file.path)@\(Int(maxPixels))" as NSString
    if let image = thumbnails.object(forKey: key) { return image }
    guard let url = try? await fileURL(save, file) else { return nil }
    let image = await Task.detached(priority: .userInitiated) {
      Self.downsample(url, maxPixels: maxPixels)
    }.value
    if let image { thumbnails.setObject(image, forKey: key) }
    return image
  }

  nonisolated static func downsample(_ url: URL, maxPixels: CGFloat) -> UIImage? {
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options) else { return nil }
    let thumbnailOptions = [
      kCGImageSourceCreateThumbnailFromImageAlways: true,
      kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceShouldCacheImmediately: true,
      kCGImageSourceThumbnailMaxPixelSize: maxPixels,
    ] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions) else { return nil }
    return UIImage(cgImage: image)
  }

  // MARK: Storage

  func cacheSize() async -> Int64 { await cache.size() }

  func clearCache() async {
    await cache.clear()
    thumbnails.removeAllObjects()
  }

  /// Deletes this iPhone's index and downloaded files. The bucket isn't touched.
  func removeLocalCopy() {
    let cache = cache
    Task { await cache.clear() }
    for suffix in ["", "-wal", "-shm"] {
      try? FileManager.default.removeItem(at: URL(filePath: databaseURL.path(percentEncoded: false) + suffix))
    }
  }

  var bucketLine: String {
    let host = URL(string: saved.bucket.endpoint)?.host() ?? "Amazon S3"
    return "\(saved.bucket.bucket) at \(host)"
  }
}

/// Why a link or photo didn't reach the bucket.
struct SendFailure: Error {
  let message: String

  init(_ error: Error) {
    message = switch ConnectFailure(error) {
    case .unreachable: "Couldn't send. Check your connection and try again."
    case .keysRejected: "The bucket refused this iPhone's keys. Connect again in Settings."
    default: "Couldn't send to the bucket. Try again."
    }
  }

  init(message: String) { self.message = message }
}
