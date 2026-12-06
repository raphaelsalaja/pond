import Foundation

private struct ListMatch {
  let indent: Int
  let ordered: Bool
  let content: String
}

enum MarkdownRenderer {
  private static let maximumInputBytes = 512 * 1024

  static func renderFile(at url: URL) -> String {
    guard let handle = try? FileHandle(forReadingFrom: url) else {
      return "<p class=\"library-error\">Unable to Read Markdown</p>"
    }
    defer { try? handle.close() }
    let data = handle.readData(ofLength: maximumInputBytes + 1)
    let truncated = data.count > maximumInputBytes
    let bytes = truncated ? data.prefix(maximumInputBytes) : data
    let markdown = String(data: bytes, encoding: .utf8) ?? String(decoding: bytes, as: UTF8.self)
    let resolver = ImageResolver(baseURL: url.deletingLastPathComponent())
    var body = render(markdown: markdown, images: resolver)
    if truncated {
      body += "<p class=\"truncation\">Preview truncated at 512 KiB.</p>"
    }
    return body
  }

  static func render(markdown: String, images: ImageResolver) -> String {
    let normalized = markdown
      .replacingOccurrences(of: "\r\n", with: "\n")
      .replacingOccurrences(of: "\r", with: "\n")
    let split = splitFrontmatter(normalized)
    var lines = split.markdown.components(separatedBy: "\n")
    var index = 0
    var body = ""
    if let frontmatter = split.frontmatter, !frontmatter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      body += "<div class=\"frontmatter\"><div class=\"frontmatter-title\">Metadata</div>"
      body += "<div class=\"frontmatter-body\">"
      body += escapeHTML(frontmatter.trimmingCharacters(in: .whitespacesAndNewlines))
        .replacingOccurrences(of: "\n", with: "<br>")
      body += "</div></div>"
    }
    body += renderBlocks(lines: &lines, index: &index, images: images)
    return body
  }

  private static func splitFrontmatter(_ markdown: String) -> (frontmatter: String?, markdown: String) {
    let lines = markdown.components(separatedBy: "\n")
    guard lines.first?.trimmingCharacters(in: .whitespaces) == "---" else {
      return (nil, markdown)
    }
    for index in 1..<lines.count where lines[index].trimmingCharacters(in: .whitespaces) == "---" {
      let frontmatter = lines[1..<index].joined(separator: "\n")
      let rest = lines.dropFirst(index + 1).joined(separator: "\n")
      return (frontmatter, rest)
    }
    return (nil, markdown)
  }

  private static func renderBlocks(lines: inout [String], index: inout Int, images: ImageResolver) -> String {
    var html = ""
    while index < lines.count {
      let line = lines[index]
      if isBlank(line) {
        index += 1
        continue
      }
      if let fence = fenceStart(line) {
        html += renderFence(lines: lines, index: &index, fence: fence)
        continue
      }
      if let heading = headingMatch(line) {
        html += "<h\(heading.level)>\(renderInline(heading.text, images: images))</h\(heading.level)>"
        index += 1
        continue
      }
      if isHorizontalRule(line) {
        html += "<hr>"
        index += 1
        continue
      }
      if isTableStart(lines: lines, index: index) {
        html += renderTable(lines: lines, index: &index, images: images)
        continue
      }
      if isBlockquote(line) {
        html += renderBlockquote(lines: lines, index: &index, images: images)
        continue
      }
      if let list = listMatch(line) {
        html += renderList(lines: lines, index: &index, list: list, images: images)
        continue
      }
      if isIndentedCodeStart(line) {
        html += renderIndentedCode(lines: lines, index: &index)
        continue
      }
      html += renderParagraph(lines: lines, index: &index, images: images)
    }
    return html
  }

  private static func isBlank(_ line: String) -> Bool {
    line.trimmingCharacters(in: .whitespaces).isEmpty
  }

  private static func indentWidth(_ line: String) -> Int {
    var width = 0
    for character in line {
      if character == " " { width += 1 }
      else if character == "\t" { width += 4 }
      else { break }
    }
    return width
  }

  private static func dedent(_ line: String, by width: Int) -> String {
    var remaining = width
    var index = line.startIndex
    while index < line.endIndex && remaining > 0 {
      if line[index] == " " {
        remaining -= 1
      } else if line[index] == "\t" {
        remaining -= 4
      } else {
        break
      }
      index = line.index(after: index)
    }
    return String(line[index...])
  }

  private static func fenceStart(_ line: String) -> (marker: String, language: String?)? {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    for marker in ["```", "~~~"] where trimmed.hasPrefix(marker) {
      let info = trimmed.dropFirst(marker.count).trimmingCharacters(in: .whitespaces)
      return (marker, info.isEmpty ? nil : String(info.split(separator: " ").first ?? ""))
    }
    return nil
  }

  private static func renderFence(
    lines: [String],
    index: inout Int,
    fence: (marker: String, language: String?)
  ) -> String {
    index += 1
    var code: [String] = []
    while index < lines.count {
      let line = lines[index]
      if line.trimmingCharacters(in: .whitespaces).hasPrefix(fence.marker) {
        index += 1
        break
      }
      code.append(line)
      index += 1
    }
    let language = fence.language?.isEmpty == false ? " class=\"language-\(escapeHTMLAttribute(fence.language ?? ""))\"" : ""
    return "<pre><code\(language)>\(escapeHTML(code.joined(separator: "\n")))</code></pre>"
  }

  private static func headingMatch(_ line: String) -> (level: Int, text: String)? {
    var level = 0
    var index = line.startIndex
    while index < line.endIndex && line[index] == "#" && level < 6 {
      level += 1
      index = line.index(after: index)
    }
    guard level > 0, index < line.endIndex, line[index] == " " else { return nil }
    var text = String(line[index...]).trimmingCharacters(in: .whitespaces)
    while text.hasSuffix("#") {
      text = String(text.dropLast()).trimmingCharacters(in: .whitespaces)
    }
    return (level, text)
  }

  private static func isHorizontalRule(_ line: String) -> Bool {
    let trimmed = line.trimmingCharacters(in: .whitespaces)
    guard trimmed.count >= 3 else { return false }
    return trimmed.allSatisfy { $0 == "-" } || trimmed.allSatisfy { $0 == "*" } || trimmed.allSatisfy { $0 == "_" }
  }

  private static func isBlockquote(_ line: String) -> Bool {
    line.trimmingCharacters(in: .whitespaces).hasPrefix(">")
  }

  private static func isIndentedCodeStart(_ line: String) -> Bool {
    indentWidth(line) >= 4 && listMatch(line) == nil
  }

  private static func renderIndentedCode(lines: [String], index: inout Int) -> String {
    var code: [String] = []
    while index < lines.count {
      let line = lines[index]
      if isBlank(line) {
        code.append("")
        index += 1
        continue
      }
      guard isIndentedCodeStart(line) else { break }
      code.append(dedent(line, by: 4))
      index += 1
    }
    while code.last?.isEmpty == true { code.removeLast() }
    return "<pre><code>\(escapeHTML(code.joined(separator: "\n")))</code></pre>"
  }

  private static func listMatch(_ line: String) -> ListMatch? {
    let indent = indentWidth(line)
    var rest = String(line.drop(while: { $0 == " " || $0 == "\t" }))
    if let marker = rest.first, ["-", "+", "*"].contains(marker), rest.count > 1, rest.dropFirst().first == " " {
      rest = String(rest.dropFirst(2))
      return ListMatch(indent: indent, ordered: false, content: rest)
    }
    var digits = 0
    var index = rest.startIndex
    while index < rest.endIndex && rest[index].isNumber {
      digits += 1
      index = rest.index(after: index)
    }
    guard digits > 0, index < rest.endIndex, rest[index] == "." || rest[index] == ")" else { return nil }
    let afterMarker = rest.index(after: index)
    guard afterMarker < rest.endIndex, rest[afterMarker] == " " else { return nil }
    return ListMatch(indent: indent, ordered: true, content: String(rest[rest.index(after: afterMarker)...]))
  }

  private static func renderList(
    lines: [String],
    index: inout Int,
    list: ListMatch,
    images: ImageResolver
  ) -> String {
    let ordered = list.ordered
    let indent = list.indent
    var items: [String] = []
    while index < lines.count, let match = listMatch(lines[index]), match.indent == indent, match.ordered == ordered {
      index += 1
      var childLines: [String] = []
      while index < lines.count {
        if isBlank(lines[index]) {
          var lookahead = index + 1
          while lookahead < lines.count && isBlank(lines[lookahead]) { lookahead += 1 }
          guard lookahead < lines.count, let next = listMatch(lines[lookahead]), next.indent == indent, next.ordered == ordered else {
            break
          }
          index = lookahead
          break
        }
        if let next = listMatch(lines[index]), next.indent <= indent { break }
        if indentWidth(lines[index]) <= indent { break }
        childLines.append(dedent(lines[index], by: indent + 2))
        index += 1
      }
      var content = match.content
      var task = ""
      if content.hasPrefix("[ ] ") || content.hasPrefix("[x] ") || content.hasPrefix("[X] ") {
        let checked = content.hasPrefix("[x] ") || content.hasPrefix("[X] ")
        task = "<input type=\"checkbox\" disabled\(checked ? " checked" : "")>"
        content = String(content.dropFirst(4))
      }
      var item = task + renderInline(content, images: images)
      if !childLines.isEmpty {
        var childIndex = 0
        item += renderBlocks(lines: &childLines, index: &childIndex, images: images)
      }
      items.append("<li>\(item)</li>")
    }
    return ordered ? "<ol>\(items.joined())</ol>" : "<ul>\(items.joined())</ul>"
  }

  private static func isTableStart(lines: [String], index: Int) -> Bool {
    guard index + 1 < lines.count, lines[index].contains("|") else { return false }
    return tableAlignments(lines[index + 1]) != nil
  }

  private static func tableCells(_ line: String) -> [String] {
    var trimmed = line.trimmingCharacters(in: .whitespaces)
    if trimmed.hasPrefix("|") { trimmed = String(trimmed.dropFirst()) }
    if trimmed.hasSuffix("|") { trimmed = String(trimmed.dropLast()) }
    return trimmed.components(separatedBy: "|").map { $0.trimmingCharacters(in: .whitespaces) }
  }

  private static func tableAlignments(_ line: String) -> [String?]? {
    let cells = tableCells(line)
    guard !cells.isEmpty else { return nil }
    var alignments: [String?] = []
    for cell in cells {
      let compact = cell.replacingOccurrences(of: " ", with: "")
      guard compact.count >= 3 else { return nil }
      let core = compact.trimmingCharacters(in: CharacterSet(charactersIn: ":"))
      guard core.count >= 3, core.allSatisfy({ $0 == "-" }) else { return nil }
      if compact.hasPrefix(":") && compact.hasSuffix(":") { alignments.append("center") }
      else if compact.hasPrefix(":") { alignments.append("left") }
      else if compact.hasSuffix(":") { alignments.append("right") }
      else { alignments.append(nil) }
    }
    return alignments
  }

  private static func renderTable(lines: [String], index: inout Int, images: ImageResolver) -> String {
    let headers = tableCells(lines[index])
    let alignments = tableAlignments(lines[index + 1]) ?? []
    index += 2
    var rows: [[String]] = []
    while index < lines.count, lines[index].contains("|"), !isBlank(lines[index]) {
      rows.append(tableCells(lines[index]))
      index += 1
    }
    func cellTag(_ tag: String, _ text: String, _ column: Int) -> String {
      let align = column < alignments.count ? alignments[column] : nil
      let attribute = align.map { " align=\"\($0)\"" } ?? ""
      return "<\(tag)\(attribute)>\(renderInline(text, images: images))</\(tag)>"
    }
    var html = "<table><thead><tr>"
    for (column, header) in headers.enumerated() { html += cellTag("th", header, column) }
    html += "</tr></thead><tbody>"
    for row in rows {
      html += "<tr>"
      for (column, cell) in row.enumerated() { html += cellTag("td", cell, column) }
      html += "</tr>"
    }
    return html + "</tbody></table>"
  }

  private static func renderBlockquote(lines: [String], index: inout Int, images: ImageResolver) -> String {
    var quoteLines: [String] = []
    while index < lines.count && isBlockquote(lines[index]) {
      var line = lines[index].trimmingCharacters(in: .whitespaces)
      line.removeFirst()
      if line.hasPrefix(" ") { line.removeFirst() }
      quoteLines.append(line)
      index += 1
    }
    var calloutType: String?
    if let first = quoteLines.first, first.hasPrefix("[!") {
      if let close = first.firstIndex(of: "]") {
        let type = String(first[first.index(first.startIndex, offsetBy: 2)..<close]).lowercased()
        if !type.isEmpty {
          calloutType = type
          let remainder = String(first[first.index(after: close)...]).trimmingCharacters(in: .whitespaces)
          quoteLines[0] = remainder
        }
      }
    }
    var childIndex = 0
    let rendered = renderBlocks(lines: &quoteLines, index: &childIndex, images: images)
    if let type = calloutType {
      let known = ["note", "tip", "warning", "caution", "important"].contains(type) ? type : "note"
      let title = type.prefix(1).uppercased() + type.dropFirst()
      return "<blockquote class=\"callout callout-\(known)\"><p class=\"callout-title\">\(escapeHTML(title))</p>\(rendered)</blockquote>"
    }
    return "<blockquote>\(rendered)</blockquote>"
  }

  private static func renderParagraph(lines: [String], index: inout Int, images: ImageResolver) -> String {
    var paragraph: [String] = []
    while index < lines.count && !isBlank(lines[index]) {
      if !paragraph.isEmpty {
        let line = lines[index]
        if fenceStart(line) != nil || headingMatch(line) != nil || isHorizontalRule(line) ||
          isTableStart(lines: lines, index: index) || isBlockquote(line) || listMatch(line) != nil ||
          isIndentedCodeStart(line) {
          break
        }
      }
      paragraph.append(lines[index])
      index += 1
    }
    let text = paragraph.joined(separator: "\n")
    return "<p>\(renderInline(text, images: images).replacingOccurrences(of: "\n", with: "<br>"))</p>"
  }

  private static func parseInlineTarget(_ text: String, opening: String.Index) -> (label: String, target: String, end: String.Index)? {
    var depth = 0
    var index = opening
    var closeLabel: String.Index?
    while index < text.endIndex {
      if text[index] == "[" { depth += 1 }
      if text[index] == "]" {
        depth -= 1
        if depth == 0 {
          closeLabel = index
          break
        }
      }
      index = text.index(after: index)
    }
    guard let labelEnd = closeLabel else { return nil }
    let afterLabel = text.index(after: labelEnd)
    guard afterLabel < text.endIndex, text[afterLabel] == "(" else { return nil }
    var targetEnd = text.index(after: afterLabel)
    while targetEnd < text.endIndex && text[targetEnd] != ")" {
      targetEnd = text.index(after: targetEnd)
    }
    guard targetEnd < text.endIndex else { return nil }
    let labelStart = text.index(after: opening)
    return (
      String(text[labelStart..<labelEnd]),
      String(text[text.index(after: afterLabel)..<targetEnd]),
      targetEnd
    )
  }

  private static func findClosing(_ text: String, token: String, from: String.Index) -> String.Index? {
    text.range(of: token, range: from..<text.endIndex)?.lowerBound
  }

  private static func renderInline(_ text: String, images: ImageResolver) -> String {
    var output = ""
    var index = text.startIndex
    while index < text.endIndex {
      let rest = text[index...]
      if rest.hasPrefix("!["), let parsed = parseInlineTarget(text, opening: text.index(after: index)) {
        output += images.imageHTML(source: parsed.target, alt: parsed.label)
        index = text.index(after: parsed.end)
        continue
      }
      if rest.hasPrefix("["), let parsed = parseInlineTarget(text, opening: index) {
        let label = parsed.label.isEmpty ? parsed.target : parsed.label
        output += "<span class=\"link\">\(renderInline(label, images: images))</span>"
        index = text.index(after: parsed.end)
        continue
      }
      if rest.hasPrefix("`"), let close = findClosing(text, token: "`", from: text.index(after: index)) {
        output += "<code>\(escapeHTML(String(text[text.index(after: index)..<close])))</code>"
        index = text.index(after: close)
        continue
      }
      var matched = false
      for token in ["**", "__", "~~"] where rest.hasPrefix(token) {
        let innerStart = text.index(index, offsetBy: token.count)
        if let close = findClosing(text, token: token, from: innerStart), close > innerStart {
          let tag = token == "~~" ? "del" : "strong"
          output += "<\(tag)>\(renderInline(String(text[innerStart..<close]), images: images))</\(tag)>"
          index = text.index(close, offsetBy: token.count)
          matched = true
        }
        break
      }
      if matched { continue }
      if (text[index] == "*" || text[index] == "_") && !rest.hasPrefix("**") && !rest.hasPrefix("__") {
        let token = String(text[index])
        let innerStart = text.index(after: index)
        if let close = findClosing(text, token: token, from: innerStart), close > innerStart {
          output += "<em>\(renderInline(String(text[innerStart..<close]), images: images))</em>"
          index = text.index(after: close)
          continue
        }
      }
      switch text[index] {
      case "&": output += "&amp;"
      case "<": output += "&lt;"
      case ">": output += "&gt;"
      case "\"": output += "&quot;"
      case "'": output += "&#39;"
      default: output.append(text[index])
      }
      index = text.index(after: index)
    }
    return output
  }
}
