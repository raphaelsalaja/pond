import Foundation

/// A parsed JSON value. Object key order isn't kept, so the phone writes records with sorted keys.
public enum JSON: Hashable, Sendable, Codable {
  case null
  case bool(Bool)
  case number(Double)
  case string(String)
  case array([JSON])
  case object([String: JSON])

  public init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() {
      self = .null
    } else if let value = try? container.decode(Bool.self) {
      self = .bool(value)
    } else if let value = try? container.decode(Double.self) {
      self = .number(value)
    } else if let value = try? container.decode(String.self) {
      self = .string(value)
    } else if let value = try? container.decode([JSON].self) {
      self = .array(value)
    } else {
      self = .object(try container.decode([String: JSON].self))
    }
  }

  public func encode(to encoder: Encoder) throws {
    var container = encoder.singleValueContainer()
    switch self {
    case .null: try container.encodeNil()
    case .bool(let value): try container.encode(value)
    case .number(let value): try container.encode(value)
    case .string(let value): try container.encode(value)
    case .array(let value): try container.encode(value)
    case .object(let value): try container.encode(value)
    }
  }

  /// Nil when the bytes aren't JSON.
  public static func parse(_ data: Data) -> JSON? {
    try? JSONDecoder().decode(JSON.self, from: data)
  }

  public subscript(key: String) -> JSON? {
    get {
      if case .object(let fields) = self { return fields[key] }
      return nil
    }
    /// Setting a key on anything but an object makes it an object.
    set {
      var fields: [String: JSON] = [:]
      if case .object(let existing) = self { fields = existing }
      fields[key] = newValue
      self = .object(fields)
    }
  }

  /// Sorted keys and two-space indents, as Pond on a computer writes Library files.
  public func encoded() throws -> Data {
    let encoder = JSONEncoder()
    encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes, .prettyPrinted]
    var data = try encoder.encode(self)
    data.append(0x0A)
    return data
  }

  public var string: String? {
    if case .string(let value) = self { return value }
    return nil
  }

  public var number: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  public var bool: Bool? {
    if case .bool(let value) = self { return value }
    return nil
  }

  public var array: [JSON]? {
    if case .array(let value) = self { return value }
    return nil
  }
}

/// A port of `packages/sync/src/merge.ts`. A nil slot is a key or record one side doesn't have.
enum JSONMerge {
  /// Three-way merge of two edits of one JSON document. Where both sides changed the same value, `oursWins` picks the side.
  static func merge(base: JSON?, ours: JSON, theirs: JSON, oursWins: Bool) -> JSON {
    slot(base, ours, theirs, oursWins) ?? ours
  }

  private static func tagKey(_ name: String) -> String {
    name.precomposedStringWithCanonicalMapping
      .trimmingCharacters(in: .whitespacesAndNewlines.union(CharacterSet(charactersIn: "\u{FEFF}")))
      .lowercased()
  }

  static func tagNames(_ value: JSON?) -> [String]? {
    guard let list = value?.array else { return nil }
    let names = list.compactMap(\.string)
    return names.count == list.count ? names : nil
  }

  static func sameSpellings(_ left: [String], _ right: [String]) -> Bool {
    left.elementsEqual(right) { $0.utf8.elementsEqual($1.utf8) }
  }

  static func mergeSaveTags(_ prior: JSON?, _ left: [String], _ right: [String]) -> [String]? {
    guard let original = tagNames(prior ?? .array([])) else { return nil }
    if prior != nil && sameSpellings(original, left) { return right }
    if prior != nil && sameSpellings(original, right) { return left }

    func byName(_ names: [String]) -> [String: String] {
      Dictionary(names.map { (tagKey($0), $0) }, uniquingKeysWith: { _, last in last })
    }
    let before = byName(original)
    let incoming = byName(right)
    var tags = byName(left)
    for key in before.keys where incoming[key] == nil { tags[key] = nil }
    for (key, name) in incoming {
      if before[key] != nil && tags[key] == nil { continue }
      if before[key]?.utf8.elementsEqual(name.utf8) != true { tags[key] = name }
    }
    var seen = Set<String>()
    let keys = (left + right).map(tagKey).filter { seen.insert($0).inserted }
    return keys.compactMap { tags[$0] }
  }

  private static func slot(_ base: JSON?, _ ours: JSON?, _ theirs: JSON?, _ oursWins: Bool) -> JSON? {
    if ours == theirs { return ours }
    if base == ours { return theirs }
    if base == theirs { return ours }
    /// An edit beats a delete, so nothing written on one device disappears because another removed it.
    guard let ours else { return theirs }
    guard let theirs else { return ours }
    if case .object(let left) = ours, case .object(let right) = theirs {
      if case .object(let root) = base {
        return records(root, left, right, oursWins)
      }
      return records([:], left, right, oursWins)
    }
    if let left = idList(ours), let right = idList(theirs) {
      return idLists(idList(base) ?? [], left, right, oursWins)
    }
    return oursWins ? ours : theirs
  }

  private static func records(
    _ base: [String: JSON], _ ours: [String: JSON], _ theirs: [String: JSON], _ oursWins: Bool
  ) -> JSON {
    var merged: [String: JSON] = [:]
    for key in Set(ours.keys).union(theirs.keys) {
      if let value = slot(base[key], ours[key], theirs[key], oursWins) {
        merged[key] = value
      }
    }
    return .object(merged)
  }

  /// Arrays whose items are all records with a unique string `id`, such as folders or saved views.
  private static func idList(_ value: JSON?) -> [(id: String, value: JSON)]? {
    guard case .array(let items) = value, !items.isEmpty else { return nil }
    var seen = Set<String>()
    var out: [(id: String, value: JSON)] = []
    for item in items {
      guard let id = item["id"]?.string, seen.insert(id).inserted else { return nil }
      out.append((id, item))
    }
    return out
  }

  private static func idLists(
    _ base: [(id: String, value: JSON)], _ ours: [(id: String, value: JSON)],
    _ theirs: [(id: String, value: JSON)], _ oursWins: Bool
  ) -> JSON {
    let baseItems = Dictionary(base.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let ourItems = Dictionary(ours.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let theirItems = Dictionary(theirs.map { ($0.id, $0.value) }, uniquingKeysWith: { first, _ in first })
    let ids = ours.map(\.id) + theirs.map(\.id).filter { ourItems[$0] == nil }
    return .array(
      ids.compactMap { slot(baseItems[$0], ourItems[$0], theirItems[$0], oursWins) })
  }
}
