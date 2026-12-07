import Foundation

enum LibraryPreview {
  private static let maximumMetadataBytes = 256 * 1024

  private static func canonical(_ url: URL) -> URL {
    url.standardizedFileURL.resolvingSymlinksInPath()
  }

  private static func inside(_ url: URL, root: URL) -> Bool {
    let rootPath = root.path
    let path = url.path
    return path == rootPath || path.hasPrefix(rootPath.hasSuffix("/") ? rootPath : rootPath + "/")
  }

  private static func bundleName(_ url: URL) -> String {
    let name = url.deletingPathExtension().lastPathComponent
    return name.isEmpty ? "Pond Library" : name
  }

  private static func fallbackCard(_ url: URL) -> String {
    """
    <div class="library-card">
      <div class="library-kind">Pond Library</div>
      <h1 class="library-title">\(escapeHTML(bundleName(url)))</h1>
      <p class="library-error">Unable to Read Library Metadata</p>
    </div>
    """
  }

  private static func metadataData(root: URL) -> Data? {
    let metadata = canonical(root.appendingPathComponent("metadata.json"))
    guard inside(metadata, root: root),
          let values = try? metadata.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey]),
          values.isRegularFile == true,
          let size = values.fileSize,
          size <= maximumMetadataBytes
    else { return nil }
    return try? Data(contentsOf: metadata)
  }

  private static func itemCount(root: URL) -> Int? {
    let items = canonical(root.appendingPathComponent("items"))
    guard inside(items, root: root),
          let values = try? items.resourceValues(forKeys: [.isDirectoryKey]),
          values.isDirectory == true,
          let children = try? FileManager.default.contentsOfDirectory(
            at: items,
            includingPropertiesForKeys: nil,
            options: [.skipsHiddenFiles]
          )
    else { return nil }
    return children.count
  }

  static func renderPackage(at url: URL) -> String {
    let root = canonical(url)
    guard let data = metadataData(root: root),
          let object = try? JSONSerialization.jsonObject(with: data),
          let metadata = object as? [String: Any]
    else { return fallbackCard(url) }

    let name = (metadata["name"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
    let title = name?.isEmpty == false ? name ?? bundleName(url) : bundleName(url)
    let count = itemCount(root: root)
    let countText = count.map { $0 == 1 ? "1 item" : "\($0) items" } ?? "Item count unavailable"
    return """
    <div class="library-card">
      <div class="library-kind">Pond Library</div>
      <h1 class="library-title">\(escapeHTML(title))</h1>
      <p class="library-count">\(escapeHTML(countText))</p>
      <p class="library-note">Open Pond to browse this Library.</p>
    </div>
    """
  }
}
