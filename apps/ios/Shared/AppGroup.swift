import Foundation

/// The folder the app and its share extension both see.
enum AppGroup {
  static let identifier = "group.so.pond.ios"

  static var container: URL {
    FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: identifier)
      ?? URL.applicationSupportDirectory
  }
}

/// What the share extension couldn't send, such as while offline. The app sends it on its next refresh.
/// Each item is a folder holding `item.json` and, for files, the files themselves.
enum Outbox {
  struct Item: Codable {
    var link: String?
    var files: [String]?
  }

  static var folder: URL { AppGroup.container.appending(path: "Outbox") }

  /// Keeps a link or files to send later. Files are moved in, so `files` must be this process's own copies.
  static func add(link: URL? = nil, files: [URL] = []) throws {
    let item = folder.appending(path: UUID().uuidString)
    try FileManager.default.createDirectory(at: item, withIntermediateDirectories: true)
    for file in files {
      try FileManager.default.moveItem(at: file, to: item.appending(path: file.lastPathComponent))
    }
    let record = Item(link: link?.absoluteString, files: files.isEmpty ? nil : files.map(\.lastPathComponent))
    /// `item.json` goes last, so the app never reads an item still being written.
    try JSONEncoder().encode(record).write(to: item.appending(path: "item.json"), options: .atomic)
  }

  /// Each complete item, oldest first, with the files inside its folder.
  static func items() -> [(folder: URL, link: URL?, files: [URL])] {
    let found = (try? FileManager.default.contentsOfDirectory(
      at: folder, includingPropertiesForKeys: [.creationDateKey])) ?? []
    return found
      .compactMap { url -> (Date, (URL, URL?, [URL]))? in
        guard let data = try? Data(contentsOf: url.appending(path: "item.json")),
          let item = try? JSONDecoder().decode(Item.self, from: data)
        else { return nil }
        let created = (try? url.resourceValues(forKeys: [.creationDateKey]).creationDate) ?? .distantPast
        return (created, (url, item.link.flatMap(URL.init(string:)), (item.files ?? []).map { url.appending(path: $0) }))
      }
      .sorted { $0.0 < $1.0 }
      .map { $0.1 }
  }

  static func remove(_ item: URL) { try? FileManager.default.removeItem(at: item) }
}
