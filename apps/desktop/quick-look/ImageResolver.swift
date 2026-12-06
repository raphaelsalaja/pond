import Foundation

final class ImageResolver {
  private let root: URL
  private var loaded = 0
  private var loadedBytes = 0
  private let maximumImages = 16
  private let maximumImageBytes = 4 * 1024 * 1024
  private let maximumTotalBytes = 12 * 1024 * 1024

  init(baseURL: URL) {
    root = baseURL.standardizedFileURL.resolvingSymlinksInPath()
  }

  private func placeholder(_ alt: String) -> String {
    let label = alt.isEmpty ? "Image unavailable" : "Image unavailable: \(alt)"
    return "<span class=\"image-placeholder\">\(escapeHTML(label))</span>"
  }

  private func insideRoot(_ url: URL) -> Bool {
    let rootPath = root.path
    let path = url.path
    return path == rootPath || path.hasPrefix(rootPath.hasSuffix("/") ? rootPath : rootPath + "/")
  }

  private func mimeType(for url: URL) -> String? {
    switch url.pathExtension.lowercased() {
    case "png": return "image/png"
    case "jpg", "jpeg": return "image/jpeg"
    case "webp": return "image/webp"
    case "gif": return "image/gif"
    case "avif": return "image/avif"
    default: return nil
    }
  }

  func imageHTML(source: String, alt: String) -> String {
    guard loaded < maximumImages else { return placeholder(alt) }
    var clean = source.trimmingCharacters(in: .whitespacesAndNewlines)
    if clean.hasPrefix("<") && clean.hasSuffix(">") {
      clean = String(clean.dropFirst().dropLast())
    }
    clean = clean.components(separatedBy: .whitespaces).first ?? clean
    guard !clean.isEmpty,
          !clean.contains("://"),
          !clean.lowercased().hasPrefix("data:"),
          !clean.hasPrefix("/"),
          !clean.hasPrefix("#"),
          let decoded = clean.removingPercentEncoding,
          !decoded.hasPrefix("/"),
          !decoded.split(separator: "/").contains(".."),
          mimeType(for: URL(fileURLWithPath: decoded)) != nil
    else { return placeholder(alt) }

    let candidate = root.appendingPathComponent(decoded)
      .standardizedFileURL
      .resolvingSymlinksInPath()
    guard insideRoot(candidate), mimeType(for: candidate) != nil else { return placeholder(alt) }

    do {
      let values = try candidate.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
      guard values.isRegularFile == true,
            let size = values.fileSize,
            size <= maximumImageBytes,
            loadedBytes + size <= maximumTotalBytes
      else { return placeholder(alt) }
      let data = try Data(contentsOf: candidate)
      guard data.count <= maximumImageBytes else { return placeholder(alt) }
      loaded += 1
      loadedBytes += data.count
      let type = mimeType(for: candidate) ?? "image/png"
      return "<img src=\"data:\(type);base64,\(data.base64EncodedString())\" alt=\"\(escapeHTMLAttribute(alt))\">"
    } catch {
      return placeholder(alt)
    }
  }
}
