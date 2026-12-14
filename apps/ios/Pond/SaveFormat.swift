import Foundation
import PondSync

/// How the desktop app writes a Save's dates and file type, so both read the same.
enum SaveFormat {
  private static let formatter: DateFormatter = {
    let formatter = DateFormatter()
    formatter.locale = Locale(identifier: "en_US_POSIX")
    formatter.dateFormat = "yyyy/MM/dd HH:mm"
    return formatter
  }()

  /// `2026/12/14 16:19`, the desktop's absolute date.
  static func date(_ date: Date) -> String { formatter.string(from: date) }

  /// `125 KiB`, the desktop's file size.
  static func size(_ bytes: Int) -> String {
    let units = ["B", "KiB", "MiB", "GiB", "TiB"]
    var value = Double(bytes)
    var unit = 0
    while value >= 1024, unit < units.count - 1 {
      value /= 1024
      unit += 1
    }
    let rounded = unit == 0 || value >= 10 ? String(Int(value.rounded())) : String(format: "%.1f", value)
    return "\(rounded)\u{00A0}\(units[unit])"
  }
}

extension SaveSummary {
  /// The file type the desktop shows in a tile's corner: the file's extension, else its kind.
  var typeLabel: String? {
    if mediaType?.lowercased() == "link", url.hasPrefix("http") { return "Web" }
    if let file = original {
      let ext = (file.path as NSString).pathExtension.lowercased()
      if ext.range(of: "^[a-z0-9]{1,12}$", options: .regularExpression) != nil { return ext.uppercased() }
      if let subtype = file.mimeType?.split(separator: "/").last?.split(separator: ";").first {
        return subtype.uppercased()
      }
    }
    switch mediaType?.lowercased() {
    case "text": return "Text"
    case "video": return "Video"
    case "image": return "Image"
    case "link": return "Website"
    case let media?: return media.uppercased()
    case nil: return url.isEmpty ? nil : "Link"
    }
  }
}
