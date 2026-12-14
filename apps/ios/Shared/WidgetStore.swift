import Foundation

/// A Save as the Home Screen widget shows it.
struct WidgetSave: Codable, Hashable, Identifiable {
  /// The Save's id, also the name of its image in the widget's folder.
  var id: String
  var title: String?
  /// Width over height, so the widget keeps each image's shape.
  var aspect: Double
  var hasImage: Bool
}

/// The recent Saves the app leaves in the shared folder for the widget, which can't read the Library itself.
enum WidgetStore {
  static let kind = "RecentSaves"
  static var folder: URL { AppGroup.container.appending(path: "Widget") }
  private static var list: URL { folder.appending(path: "recent.json") }

  static func imageURL(_ id: String) -> URL { folder.appending(path: "\(id).jpg") }

  static func read() -> [WidgetSave] {
    guard let data = try? Data(contentsOf: list) else { return [] }
    return (try? JSONDecoder().decode([WidgetSave].self, from: data)) ?? []
  }

  /// Writes the list and deletes images no Save in it uses.
  static func write(_ saves: [WidgetSave]) throws {
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    try JSONEncoder().encode(saves).write(to: list, options: .atomic)
    let kept = Set(saves.map { "\($0.id).jpg" })
    let files = (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? []
    for file in files where file.pathExtension == "jpg" && !kept.contains(file.lastPathComponent) {
      try? FileManager.default.removeItem(at: file)
    }
  }

  /// The link that opens a Save in the app.
  static func link(_ id: String) -> URL { URL(string: "pond://save/\(id)")! }
}
