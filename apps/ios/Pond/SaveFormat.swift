import Foundation
import PondSync

/// Dates and sizes the way iOS writes them.
enum SaveFormat {
  private static let full: DateFormatter = {
    let formatter = DateFormatter()
    formatter.dateStyle = .medium
    formatter.timeStyle = .short
    formatter.doesRelativeDateFormatting = true
    return formatter
  }()

  /// `Today at 9:19 PM` or `Dec 10, 2026 at 11:54 AM`, for a Save's details.
  static func date(_ date: Date) -> String { full.string(from: date) }

  /// `9:19 PM` today, then `Yesterday`, `Dec 10`, and `Dec 10, 2025` before this year, as Files and Photos date items.
  static func shortDate(_ date: Date, now: Date = .now, calendar: Calendar = .current) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return date.formatted(date: .omitted, time: .shortened) }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now), calendar.isDate(date, inSameDayAs: yesterday) {
      return String(localized: "Yesterday")
    }
    if calendar.isDate(date, equalTo: now, toGranularity: .year) {
      return date.formatted(.dateTime.month(.abbreviated).day())
    }
    return date.formatted(date: .abbreviated, time: .omitted)
  }

  /// `125 KB`, as Files writes a file's size.
  static func size(_ bytes: Int) -> String { Int64(bytes).formatted(.byteCount(style: .file)) }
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
