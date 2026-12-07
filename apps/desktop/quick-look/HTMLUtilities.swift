import Foundation

func escapeHTML(_ text: String) -> String {
  var escaped = ""
  for character in text {
    switch character {
    case "&": escaped += "&amp;"
    case "<": escaped += "&lt;"
    case ">": escaped += "&gt;"
    case "\"": escaped += "&quot;"
    case "'": escaped += "&#39;"
    default: escaped.append(character)
    }
  }
  return escaped
}

func escapeHTMLAttribute(_ text: String) -> String {
  escapeHTML(text)
}

func previewDocument(body: String) -> String {
  """
  <!doctype html>
  <html>
  <head>
  <meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'none'; style-src 'self'; font-src 'self' data:; img-src data:; connect-src 'none'; media-src 'none'; object-src 'none'; child-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <link rel="stylesheet" href="preview.css">
  </head>
  <body><main>\(body)</main></body>
  </html>
  """
}

private let allowedTags: Set<String> = [
  "h1", "h2", "h3", "h4", "h5", "h6", "p", "br", "hr", "ul", "ol", "li",
  "input", "blockquote", "pre", "code", "table", "thead", "tbody", "tr", "th",
  "td", "strong", "em", "del", "kbd", "sup", "sub", "span", "div", "img",
]

private let emittedClasses: Set<String> = [
  "link", "image-placeholder", "frontmatter", "frontmatter-title", "frontmatter-body",
  "truncation", "callout", "callout-note", "callout-tip", "callout-warning",
  "callout-caution", "callout-important", "callout-title", "library-card", "library-kind",
  "library-title", "library-count", "library-note", "library-error",
]

private struct HTMLTag {
  let raw: String
  let end: String.Index
}

private struct HTMLAttribute {
  let name: String
  let value: String?
}

private func scanTag(in html: String, at start: String.Index) -> HTMLTag? {
  var index = html.index(after: start)
  var quote: Character?
  while index < html.endIndex {
    let character = html[index]
    if let active = quote {
      if character == active { quote = nil }
    } else if character == "\"" || character == "'" {
      quote = character
    } else if character == ">" {
      return HTMLTag(raw: String(html[html.index(after: start)..<index]), end: index)
    }
    index = html.index(after: index)
  }
  return nil
}

private func parseAttributes(_ text: String) -> [HTMLAttribute] {
  var attributes: [HTMLAttribute] = []
  var index = text.startIndex
  func skipWhitespace() {
    while index < text.endIndex && text[index].isWhitespace {
      index = text.index(after: index)
    }
  }
  while index < text.endIndex {
    skipWhitespace()
    guard index < text.endIndex else { break }
    let nameStart = index
    while index < text.endIndex && text[index] != "=" && !text[index].isWhitespace {
      index = text.index(after: index)
    }
    let name = String(text[nameStart..<index]).lowercased()
    skipWhitespace()
    var value: String?
    if index < text.endIndex && text[index] == "=" {
      index = text.index(after: index)
      skipWhitespace()
      if index < text.endIndex && (text[index] == "\"" || text[index] == "'") {
        let quote = text[index]
        index = text.index(after: index)
        let valueStart = index
        while index < text.endIndex && text[index] != quote {
          index = text.index(after: index)
        }
        value = String(text[valueStart..<index])
        if index < text.endIndex { index = text.index(after: index) }
      } else {
        let valueStart = index
        while index < text.endIndex && !text[index].isWhitespace {
          index = text.index(after: index)
        }
        value = String(text[valueStart..<index])
      }
    }
    if !name.isEmpty { attributes.append(HTMLAttribute(name: name, value: value)) }
  }
  return attributes
}

private func cleanClassAttribute(_ value: String) -> String? {
  let classes = value.split(whereSeparator: { $0.isWhitespace }).map(String.init)
  let allowed = classes.filter { emittedClasses.contains($0) || $0.hasPrefix("language-") }
  return allowed.isEmpty ? nil : allowed.joined(separator: " ")
}

private func validImageSource(_ value: String) -> Bool {
  value.range(
    of: #"^data:image/(?:png|jpeg|webp|gif|avif);base64,[A-Za-z0-9+/=\r\n]+$"#,
    options: .regularExpression
  ) != nil
}

private func sanitizedOpeningTag(_ name: String, attributes: [HTMLAttribute]) -> String? {
  if name == "input" {
    guard attributes.contains(where: { $0.name == "type" && $0.value == "checkbox" }) else {
      return nil
    }
    var tag = "<input type=\"checkbox\""
    if attributes.contains(where: { $0.name == "disabled" }) { tag += " disabled" }
    if attributes.contains(where: { $0.name == "checked" }) { tag += " checked" }
    return tag + ">"
  }

  var kept: [String] = []
  for attribute in attributes {
    switch (name, attribute.name) {
    case (_, "class"):
      if let value = attribute.value, let cleaned = cleanClassAttribute(value) {
        kept.append("class=\"\(escapeHTMLAttribute(cleaned))\"")
      }
    case ("th", "align"), ("td", "align"):
      if let value = attribute.value, ["left", "right", "center"].contains(value) {
        kept.append("align=\"\(value)\"")
      }
    case ("img", "alt"):
      kept.append("alt=\"\(escapeHTMLAttribute(attribute.value ?? ""))\"")
    case ("img", "src"):
      if let value = attribute.value, validImageSource(value) {
        kept.append("src=\"\(value)\"")
      }
    default:
      break
    }
  }
  if name == "img" && !kept.contains(where: { $0.hasPrefix("src=") }) { return nil }
  return "<\(name)\(kept.isEmpty ? "" : " " + kept.joined(separator: " "))>"
}

func sanitizePreviewHTML(_ html: String) -> String {
  var output = ""
  var index = html.startIndex
  while index < html.endIndex {
    if html[index] != "<" {
      output.append(html[index])
      index = html.index(after: index)
      continue
    }
    guard let tag = scanTag(in: html, at: index) else {
      output.append("&lt;")
      index = html.index(after: index)
      continue
    }
    let trimmed = tag.raw.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmed.hasPrefix("!") || trimmed.hasPrefix("?") {
      index = html.index(after: tag.end)
      continue
    }
    let closing = trimmed.hasPrefix("/")
    let body = closing ? String(trimmed.dropFirst()) : trimmed
    let nameEnd = body.firstIndex(where: { $0.isWhitespace }) ?? body.endIndex
    let name = String(body[..<nameEnd]).lowercased()
    if allowedTags.contains(name) {
      if closing {
        output += "</\(name)>"
      } else {
        let attributes = parseAttributes(String(body[nameEnd...]))
        if let rendered = sanitizedOpeningTag(name, attributes: attributes) {
          output += rendered
        }
      }
    }
    index = html.index(after: tag.end)
  }
  return output
}
