import Foundation

/// Files downloaded from the bucket, named by their SHA-256 so a file is fetched once.
/// The least recently used go first when the cache passes its limit.
actor FileCache {
  let folder: URL
  let limit: Int64

  /// Files kept however long ago they were used, such as favorites kept for offline use.
  private var pinned: Set<String>
  private var pinnedKey: String { "pinned:\(folder.lastPathComponent)" }

  init(folder: URL, limit: Int64 = 2 * 1024 * 1024 * 1024) {
    self.folder = folder
    self.limit = limit
    pinned = Set(UserDefaults.standard.stringArray(forKey: "pinned:\(folder.lastPathComponent)") ?? [])
    try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  }

  /// Sets which files `trim` keeps, by name.
  func setPinned(_ names: Set<String>) {
    pinned = names
    UserDefaults.standard.set(Array(names), forKey: pinnedKey)
    trim()
  }

  /// `name` keeps the original extension, so players and Quick Look know the type.
  func url(sha256: String, name: String) -> URL {
    let ext = (name as NSString).pathExtension
    return folder.appending(path: ext.isEmpty ? sha256 : "\(sha256).\(ext)")
  }

  /// The cached copy, marked as just used, or nil.
  func cached(sha256: String, name: String) -> URL? {
    let file = url(sha256: sha256, name: name)
    guard FileManager.default.fileExists(atPath: file.path(percentEncoded: false)) else { return nil }
    try? FileManager.default.setAttributes([.modificationDate: Date()], ofItemAtPath: file.path(percentEncoded: false))
    return file
  }

  func store(_ data: Data, sha256: String, name: String) throws -> URL {
    let file = url(sha256: sha256, name: name)
    try data.write(to: file, options: .atomic)
    trim()
    return file
  }

  func size() -> Int64 {
    files().reduce(0) { $0 + $1.size }
  }

  func clear() {
    for file in files() { try? FileManager.default.removeItem(at: file.url) }
  }

  /// Deletes the least recently used files until the cache fits its limit.
  func trim() {
    var listed = files()
    var total = listed.reduce(0) { $0 + $1.size }
    guard total > limit else { return }
    listed.sort { $0.used < $1.used }
    for file in listed where total > limit && !pinned.contains(file.url.lastPathComponent) {
      try? FileManager.default.removeItem(at: file.url)
      total -= file.size
    }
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
