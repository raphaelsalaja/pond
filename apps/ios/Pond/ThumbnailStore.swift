import ImageIO
import PondSync
import UIKit

/// The grid's images: each decoded once, at the size its tile draws it, and kept in memory.
///
/// A tile asks `cached` first, which answers at once, so a tile scrolled back into view never
/// flashes empty. Otherwise `image` reads the file from disk, or downloads it, then decodes it
/// off the main thread. `prefetch` does the same ahead of the scroll at a lower priority, and
/// `cancelPrefetch` drops work for tiles the scroll has left behind before it starts.
final class ThumbnailStore: @unchecked Sendable {
  enum Priority: Comparable { case ahead, visible }

  private let library: SyncedLibrary
  private let cache: FileCache
  private let memory = NSCache<NSString, UIImage>()
  private let lock = NSLock()
  /// Work started or waiting, by key, so a tile and the prefetch for it share one load.
  private var loads: [String: Task<UIImage?, Never>] = [:]
  private let decodes = Lane(width: max(2, ProcessInfo.processInfo.activeProcessorCount - 2))
  private let downloads = Lane(width: 8)

  init(library: SyncedLibrary, cache: FileCache) {
    self.library = library
    self.cache = cache
    /// About 300 grid tiles at 3× on a large phone.
    memory.totalCostLimit = 160 * 1024 * 1024
  }

  /// Sizes images are decoded at, so pinching between column counts reuses them.
  static func pixelBucket(_ pixels: CGFloat) -> Int {
    for size in [192, 320, 480, 720, 1080, 1620] where CGFloat(size) >= pixels { return size }
    return 2048
  }

  private static func key(_ save: SaveSummary, _ file: SaveFile, _ bucket: Int) -> String {
    "\(save.folder)/\(file.path):\(file.size)@\(bucket)"
  }

  /// The image if it's in memory: the size asked for, or else the nearest that is, to stand in
  /// while the right one loads. `exact` says which.
  func cached(_ save: SaveSummary, pixels: CGFloat) -> (image: UIImage, exact: Bool)? {
    guard let file = save.thumbnail else { return nil }
    let bucket = Self.pixelBucket(pixels)
    if let image = memory.object(forKey: Self.key(save, file, bucket) as NSString) { return (image, true) }
    for other in [2048, 1620, 1080, 720, 480, 320, 192] where other != bucket {
      if let image = memory.object(forKey: Self.key(save, file, other) as NSString) { return (image, false) }
    }
    return nil
  }

  /// The image at about `pixels` on its long side, loaded if it has to be.
  func image(_ save: SaveSummary, pixels: CGFloat, priority: Priority = .visible) async -> UIImage? {
    guard let file = save.thumbnail else { return nil }
    let bucket = Self.pixelBucket(pixels)
    let key = Self.key(save, file, bucket)
    if let image = memory.object(forKey: key as NSString) { return image }
    let (task, joined): (Task<UIImage?, Never>, Bool) = lock.withLock {
      if let running = loads[key] {
        if priority == .visible { Task { await decodes.promote(key); await downloads.promote(key) } }
        return (running, true)
      }
      let task = Task.detached(priority: priority == .visible ? .userInitiated : .utility) { [self] in
        await load(save, file, bucket: bucket, key: key, priority: priority)
      }
      loads[key] = task
      return (task, false)
    }
    let image = await task.value
    /// A prefetch this joined was dropped before it started: load it now, for the tile on screen.
    if image == nil, joined, priority == .visible { return await self.image(save, pixels: pixels) }
    return image
  }

  /// Starts loading what the next screens of the grid will show.
  func prefetch(_ saves: [SaveSummary], pixels: CGFloat) {
    for save in saves where save.thumbnail != nil && cached(save, pixels: pixels)?.exact != true {
      Task { _ = await image(save, pixels: pixels, priority: .ahead) }
    }
  }

  /// Drops prefetches for Saves the scroll has moved away from, if they haven't started.
  func cancelPrefetch(_ saves: [SaveSummary], pixels: CGFloat) {
    let bucket = Self.pixelBucket(pixels)
    let keys = saves.compactMap { save in save.thumbnail.map { Self.key(save, $0, bucket) } }
    Task {
      for key in keys {
        await decodes.cancel(key)
        await downloads.cancel(key)
      }
    }
  }

  func removeAll() { memory.removeAllObjects() }

  private func load(_ save: SaveSummary, _ file: SaveFile, bucket: Int, key: String, priority: Priority) async
    -> UIImage?
  {
    defer { lock.withLock { _ = loads.removeValue(forKey: key) } }
    guard let url = await fileURL(save, file, key: key, priority: priority) else { return nil }
    let decoded = await decodes.run(key: key, priority: priority) {
      Self.downsample(url, maxPixels: CGFloat(bucket))
    }
    guard let image = decoded ?? nil else { return nil }
    let cost = Int(image.size.width * image.size.height * image.scale * image.scale * 4)
    memory.setObject(image, forKey: key as NSString, cost: cost)
    return image
  }

  /// The file on disk: found by the index alone when it can be, so a cached file never waits on
  /// a refresh; downloaded otherwise.
  private func fileURL(_ save: SaveSummary, _ file: SaveFile, key: String, priority: Priority) async -> URL? {
    if let sha = library.reader.fileVersion(folder: save.folder, file: file),
      let found = cache.cached(sha256: sha, name: file.path)
    {
      return found
    }
    let downloaded: URL?? = await downloads.run(key: key, priority: priority) { [library, cache] in
      guard let entry = try? await library.version(folder: save.folder, file: file) else { return nil }
      if let found = cache.cached(sha256: entry.sha256, name: file.path) { return found }
      guard let data = try? await library.fileData(entry) else { return nil }
      return try? cache.store(data, sha256: entry.sha256, name: file.path)
    }
    return downloaded ?? nil
  }

  /// Decodes at `maxPixels` on the long side, so a 40 MB photo never decodes at full size, and
  /// before it reaches the screen, so the main thread never does it.
  nonisolated static func downsample(_ url: URL, maxPixels: CGFloat) -> UIImage? {
    let options = [kCGImageSourceShouldCache: false] as CFDictionary
    guard let source = CGImageSourceCreateWithURL(url as CFURL, options) else { return nil }
    let thumbnailOptions =
      [
        kCGImageSourceCreateThumbnailFromImageAlways: true,
        kCGImageSourceCreateThumbnailWithTransform: true,
        kCGImageSourceShouldCacheImmediately: true,
        kCGImageSourceThumbnailMaxPixelSize: maxPixels,
      ] as CFDictionary
    guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnailOptions) else { return nil }
    return UIImage(cgImage: image)
  }
}

/// Runs at most `width` jobs at once, visible ones first. A job waiting for a slot can be
/// dropped, or moved ahead when a tile on screen needs it.
actor Lane {
  private let width: Int
  private var running = 0
  private var waiting: [(key: String, priority: ThumbnailStore.Priority, go: CheckedContinuation<Bool, Never>)] =
    []

  init(width: Int) { self.width = width }

  /// Runs `work` when a slot is free. Nil if it was dropped before it started.
  func run<T: Sendable>(
    key: String, priority: ThumbnailStore.Priority, _ work: @Sendable @escaping () async -> T
  ) async -> T? {
    if running >= width {
      let go = await withCheckedContinuation { continuation in
        waiting.append((key, priority, continuation))
        /// A long fling queues more than it can load; the oldest read-ahead is behind it by now.
        if waiting.count > 160, let stale = waiting.firstIndex(where: { $0.priority == .ahead }) {
          waiting.remove(at: stale).go.resume(returning: false)
        }
      }
      guard go else { return nil }
    } else {
      running += 1
    }
    defer { next() }
    return await work()
  }

  func cancel(_ key: String) {
    guard let index = waiting.firstIndex(where: { $0.key == key && $0.priority == .ahead }) else { return }
    waiting.remove(at: index).go.resume(returning: false)
  }

  func promote(_ key: String) {
    guard let index = waiting.firstIndex(where: { $0.key == key }) else { return }
    let job = waiting.remove(at: index)
    waiting.append((job.key, .visible, job.go))
  }

  /// Hands the slot to the newest visible job, as the tile asked last is the one still on screen;
  /// else to the read-ahead in the order it was asked, nearest first.
  private func next() {
    if let index = waiting.lastIndex(where: { $0.priority == .visible }) ?? waiting.indices.first {
      waiting.remove(at: index).go.resume(returning: true)
    } else {
      running -= 1
    }
  }
}
