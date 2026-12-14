import Foundation

/// Files downloaded from the Library, named by their version so a file is fetched once.
/// The least recently used go first when the cache passes its limit.
///
/// Safe from any thread, so a grid tile can find its file without waiting on anything else.
/// It lists the folder once, then keeps a running total, so storing a file stays quick with
/// thousands cached.
final class FileCache: @unchecked Sendable {
  let folder: URL
  let limit: Int64

  private let lock = NSLock()
  /// Files kept however long ago they were used, such as favorites kept for offline use.
  private var pinned: Set<String>
  /// Bytes on disk, counted when first needed.
  private var total: Int64?
  /// Files marked as used since launch. One mark a launch is enough to order them for `trim`,
  /// and saves a disk write on every lookup.
  private var touched: Set<String> = []
  private var pinnedKey: String { "pinned:\(folder.lastPathComponent)" }

  init(folder: URL, limit: Int64 = 2 * 1024 * 1024 * 1024) {
    self.folder = folder
    self.limit = limit
    pinned = Set(UserDefaults.standard.stringArray(forKey: "pinned:\(folder.lastPathComponent)") ?? [])
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  /// Sets which files `trim` keeps, by name.
  func setPinned(_ names: Set<String>) {
    lock.withLock {
      pinned = names
      UserDefaults.standard.set(Array(names), forKey: pinnedKey)
    }
    trim()
  }

  /// `name` keeps the original extension, so players and Quick Look know the type.
  func url(sha256: String, name: String) -> URL {
    let ext = (name as NSString).pathExtension
    return folder.appending(path: ext.isEmpty ? sha256 : "\(sha256).\(ext)")
  }

  /// The cached copy, marked as used, or nil.
  func cached(sha256: String, name: String) -> URL? {
    let file = url(sha256: sha256, name: name)
    let path = file.path(percentEncoded: false)
    guard FileManager.default.fileExists(atPath: path) else { return nil }
    let first = lock.withLock { touched.insert(file.lastPathComponent).inserted }
    if first { try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: path) }
    return file
  }

  func store(_ data: Data, sha256: String, name: String) throws -> URL {
    let file = url(sha256: sha256, name: name)
    try data.write(to: file, options: .atomic)
    let over = lock.withLock {
      if total != nil { total! += Int64(data.count) }
      return (total ?? limit + 1) > limit
    }
    if over { trim() }
    return file
  }

  func size() -> Int64 {
    let counted = files().reduce(0) { $0 + $1.size }
    lock.withLock { total = counted }
    return counted
  }

  func clear() {
    for file in files() { try? FileManager.default.removeItem(at: file.url) }
    lock.withLock {
      total = 0
      touched = []
    }
  }

  /// Deletes the least recently used files until the cache fits its limit.
  func trim() {
    var listed = files()
    var sum = listed.reduce(0) { $0 + $1.size }
    let keep = lock.withLock { pinned }
    if sum > limit {
      listed.sort { $0.used < $1.used }
      for file in listed where sum > limit && !keep.contains(file.url.lastPathComponent) {
        try? FileManager.default.removeItem(at: file.url)
        sum -= file.size
      }
    }
    lock.withLock { total = sum }
  }

  private func files() -> [(url: URL, size: Int64, used: Date)] {
    let keys: [URLResourceKey] = [.fileSizeKey, .contentModificationDateKey]
    let urls = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: keys)) ?? []
    return urls.compactMap { url in
      guard let values = try? url.resourceValues(forKeys: Set(keys)) else { return nil }
      return (url, Int64(values.fileSize ?? 0), values.contentModificationDate ?? .distantPast)
    }
  }
}
