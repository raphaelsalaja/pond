import Foundation

enum PreviewRenderer {
  static func render(url: URL) -> String {
    let values = try? url.resourceValues(forKeys: [.isDirectoryKey, .isPackageKey])
    let body: String
    if values?.isDirectory == true || values?.isPackage == true || url.pathExtension.lowercased() == "pond" {
      body = LibraryPreview.renderPackage(at: url)
    } else {
      body = MarkdownRenderer.renderFile(at: url)
    }
    return previewDocument(body: sanitizePreviewHTML(body))
  }
}
